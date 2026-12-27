# Pipeline Runner

Define a pipeline as a graph of tasks, run it, and watch each task live. Independent tasks run in parallel. When one fails, everything that depends on it is skipped and the rest carries on.

Built with React, Express, MongoDB, Redis (BullMQ) and TypeScript.

## Run it

You need Docker.

```sh
docker compose up --build
```

Open http://localhost:3000. Three demo pipelines are there on first start: one that succeeds, one that recovers on retry, and one where failing tests block the deploy. If port 3000 is taken, use `PORT=3001 docker compose up --build`.

Run the tests, which use real MongoDB and Redis:

```sh
docker compose run --build --rm test
```

<details>
<summary>Develop without rebuilding images (Node 22.18 or later)</summary>

```sh
npm install
docker compose -f docker-compose.dev.yml up -d   # MongoDB and Redis only
npm run dev:api -w server
npm run dev:worker -w server
npm run dev -w web                               # http://localhost:5173
```

`npm test` and `npm run typecheck` work from the root.

</details>

## How it works

```
Browser ──HTTP──> API ──────writes run──────> MongoDB  (source of truth)
   ^               │                             ^
   │               └──queues ready tasks──┐      │ claims tasks, saves results,
   │                                      v      │ queues what is ready next
   └──SSE── API <──"run X changed"──── Redis <──> Worker (one or more)
```

1. Starting a pipeline creates a **run**: one MongoDB document with a copy of the tasks and the state of each.
2. Tasks with no unmet dependencies go on the Redis queue. Any free worker picks them up, so independent tasks overlap.
3. When a task ends, the worker saves the result, queues the tasks it unblocked and skips the ones it doomed, all in one write.
4. Every change is announced over Redis. The API forwards it to browsers, which refetch that run.

| Where | What |
| --- | --- |
| `server/src/engine/state.ts` | The rules: ordering, retries, skipping, lease expiry. No I/O. **Start here.** |
| `server/src/engine/engine.ts` | Applies the rules to stored runs, and repairs them after a crash |
| `server/src/engine/executor.ts` | Runs one attempt: claim, heartbeat, timeout, result |
| `server/src/http/app.ts` | The API |
| `web/src` | The UI |

## What happens when things fail

| Failure | Result |
| --- | --- |
| A task fails | It retries with exponential backoff up to its max attempts, then is `failed`. Its dependents are `skipped` with the reason. Other branches finish. The run ends `failed`. |
| A task hangs | Its timeout ends the attempt. |
| A worker dies mid-task | Its lease expires after 15 s. The attempt counts as failed and retries if attempts remain. The run never stays stuck in `running`. |
| A worker thought dead comes back | It no longer holds the lease, so its result is ignored. |
| Two workers get the same job | Only one can claim it. The other drops it. |
| MongoDB is briefly unreachable when a task ends | The worker keeps trying to save the result for as long as it holds the lease. |
| A worker is stopped or redeployed | Running tasks get 60 s to finish. Longer ones are treated like a crash. |
| Redis goes down or loses its data | Runs are still accepted. Every 5 s, workers queue again whatever is missing. |
| The browser disconnects | It reconnects and refetches. A 10 s poll of active runs covers a lost event. |

## Decisions and tradeoffs

**MongoDB holds the truth and Redis only carries work.** A write to both cannot be atomic, so one has to be repairable from the other. The cost is a reconcile loop. The gain is that losing Redis loses nothing.

**One document per run, instead of a collection of task runs.** MongoDB updates a single document atomically, so "task succeeded" and "next task queued" can never be saved separately, and no transactions or replica set are needed. Writers use a version number and retry on conflict. The cost is contention when many tasks of one run finish together, which is why pipelines are capped at 50 tasks. For thousands of tasks I would split them out and use transactions.

**My own scheduling on top of BullMQ, instead of BullMQ Flows.** Flows model a tree in which a job has one parent, so a task that two others depend on does not fit. Flows would also keep pipeline state in Redis.

**Tasks run at least once.** After a crash nobody can know whether the lost attempt had taken effect. Max attempts defaults to 1, so nothing repeats unless the user allows it, and tasks that allow retries should be idempotent.

**SSE instead of WebSockets.** Updates only flow from server to browser, and SSE is plain HTTP that reconnects by itself. Events say *what* changed and the browser refetches it, which costs an extra request but means a lost or reordered event cannot show wrong data.

**Independent branches continue after a failure.** The alternative is to stop the whole run at once. Continuing reports every problem in one run.

**Tasks are simulated work or HTTP requests.** The brief does not say what a task does. I left out shell commands because running user-supplied commands safely needs sandboxing. A new type is a case in `handlers.ts` plus its validation.

**Pipelines cannot be edited yet.** Runs already keep their own copy of the tasks, so adding this will not rewrite history.

## Left out

- **Login and permissions.** Anyone who can reach the app can use it. HTTP tasks can also reach the internal network, so the port is bound to localhost and must not be exposed as is.
- **Cancelling a run**, **schedules**, and **passing data between tasks**.
- **Pagination.** The lists show the newest 200 pipelines and 50 runs.
- **Browser tests.** The automated tests cover the engine and the API.

## Next steps

1. Cancel a run, and rerun only the failed part.
2. Login, and an allowlist for HTTP task targets.
3. Metrics for queue depth, task duration and expired leases.
4. Deploy to AWS: API and workers as separate ECS Fargate services, workers scaled on queue depth, ElastiCache for Redis, and MongoDB Atlas. More workers already work today with `docker compose up --scale worker=3`.
