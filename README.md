# Pipeline Runner

**When something happens in a business, several follow-up jobs must be done in the right order.** Someone orders food: take the payment, then tell the restaurant, book a delivery partner and email the receipt at the same time, then tell the customer the food is on the way. If the bank declines the card, none of the rest may happen. If no rider answers, try again.

Pipeline Runner does that work and shows where it got stuck. You describe the jobs once as a **pipeline**. Each event starts a **run** of it, and you watch every task live.

Built with React, Express, MongoDB, Redis (BullMQ) and TypeScript.

## Run it

You need Docker. No accounts, keys or `.env` file.

```sh
docker compose up --build
```

| Address | What it is |
| --- | --- |
| http://localhost:3000 | Pipeline Runner. Click **Open the demo**. |
| http://localhost:4000 | QuickBite, a pretend food website that sends orders to it |
| http://localhost:8025 | The local inbox that catches every email |

**A two-minute tour**

1. Open the demo, then open the demo shop next to it and place an order. *Food order placed* starts running by itself. Follow the link to watch it: payment first, then three tasks at once, then the last email.
2. Open the inbox and read the two emails.
3. Order again with **Bank declines it**. Payment fails, and the kitchen is never told.
4. Order again with **Busy on the first try**. The booking fails, retries and succeeds.
5. Create an account. The new company sees none of QuickBite's data.

To change ports or send real email, copy `.env.example` to `.env`. Every setting is explained there.

**Tests** use real MongoDB and Redis:

```sh
docker compose run --build --rm test
```

<details>
<summary>Develop without rebuilding images (Node 22.19 or later)</summary>

```sh
npm install
docker compose -f docker-compose.dev.yml up -d   # MongoDB, Redis and the inbox

# In four terminals. PowerShell: set variables first with $env:NAME="value"
DEMO_MODE=true npm run dev:api -w server
HTTP_ALLOWED_PRIVATE_HOSTS=localhost npm run dev:worker -w server
node demo-shop/server.ts
npm run dev -w web                               # http://localhost:5173
```

`npm test` and `npm run typecheck` work from the root. `npm run test:unit -w server` needs no databases.

</details>

## How it works

```
 QuickBite website                                         Payment, kitchen,
 (or any system)                                           rider APIs, email
        │ event                                                   ^
        v webhook                                                 │ does the tasks
       API ───────saves run──────> MongoDB <──saves results──── Worker (one or more)
        │                      (source of truth)                  ^
        └────queues ready tasks──────> Redis ─────hands out───────┘
 Browser <──live updates── API <──"run X changed"── Redis
```

1. An event arrives by webhook, or someone presses **Run**. This creates a **run**: one MongoDB document with the event data, a copy of the tasks and the state of each.
2. Tasks with nothing left to wait for go on the Redis queue. Any free worker picks them up, so independent tasks overlap.
3. When a task ends, the worker saves the result, queues the tasks it unblocked and skips the ones it doomed, all in one write.
4. Every change is announced over Redis. The API forwards it to browsers of that workspace, which refetch the run.

Tasks can use the event and earlier results: `{{input.customer.email}}`, `{{tasks.payment.paymentId}}`. A pipeline that refers to a task which might not have finished is rejected when you save it.

### Modules

Each folder in `server/src/modules` owns its data, rules, routes and unit tests. `web/src/features` mirrors it.

| Module | Job |
| --- | --- |
| `accounts` | Users, workspaces (one per customer company), sessions, invites |
| `pipelines` | What a pipeline is, and checking that it makes sense |
| `runs` | **The core.** `state.ts` holds the rules and does no I/O, so start there. `engine.ts` applies them to stored runs, `executor.ts` runs one attempt. |
| `tasks` | What a task does: call an API, send an email, or wait |
| `webhooks` | Starting runs from other systems |
| `events` | Live updates to browsers |
| `demo` | The example workspace |

## What happens when things fail

| Failure | Result |
| --- | --- |
| A task fails | It retries with exponential backoff up to its max attempts, then is `failed`. An answer that will not change, such as a declined card, fails at once. Its dependents are `skipped` with the reason. Other branches finish. The run ends `failed`. |
| A task hangs | Its timeout ends the attempt. |
| A worker dies mid-task | Its lease expires after 15 s. The attempt counts as failed and retries if attempts remain. The run never stays stuck in `running`. |
| A worker thought dead comes back | It no longer holds the lease, so its result is ignored. |
| Two workers get the same job | Only one can claim it. The other drops it. |
| The same event is delivered twice | With an `Idempotency-Key` header, it starts one run. |
| MongoDB is briefly unreachable when a task ends | The worker keeps trying to save the result for as long as it holds the lease. |
| A worker is stopped or redeployed | Running tasks get 60 s to finish. Longer ones are treated like a crash. |
| Redis goes down or loses its data | Runs are still accepted. Every 5 s, workers queue again whatever is missing. |
| The browser disconnects | It reconnects and refetches. A 10 s poll of active runs covers a lost event. |

## Decisions and tradeoffs

**MongoDB holds the truth and Redis only carries work.** A write to both cannot be atomic, so one has to be repairable from the other. The cost is a reconcile loop. The gain is that losing Redis loses nothing.

**One document per run, instead of a collection of task runs.** MongoDB updates a single document atomically, so "task succeeded" and "next task queued" can never be saved separately, and no transactions or replica set are needed. Writers use a version number and retry on conflict. The cost is contention when many tasks of one run finish together, which is why pipelines are capped at 50 tasks. For thousands of tasks I would split them out and use transactions.

**My own scheduling on top of BullMQ, instead of BullMQ Flows.** Flows model a tree in which a job has one parent, so a task that two others depend on does not fit. Flows would also keep pipeline state in Redis.

**Tasks run at least once.** After a crash nobody can know whether the lost attempt had taken effect. Max attempts defaults to 1, so nothing repeats unless the user allows it, and tasks that allow retries should be safe to repeat. API calls carry an `Idempotency-Key` that stays the same across attempts, so a payment provider that supports it charges once.

**SSE instead of WebSockets.** Updates only flow from server to browser, and SSE is plain HTTP that reconnects by itself. Events say *what* changed and the browser refetches it, which costs an extra request but means a lost or reordered event cannot show wrong data.

**Independent branches continue after a failure.** The alternative is to stop the whole run at once. Continuing reports every problem in one run.

**One database, with a workspace id on every record.** Every query for pipelines and runs includes the user's workspace, and tests check that one company cannot reach another's data. A database per customer isolates more strongly but is much more to operate.

**Sessions in the database instead of JWTs.** Logging out really ends a session, where a JWT stays valid until it expires. The cost is a lookup per request. Only a hash of the session secret is stored.

**HTTP tasks may only call public addresses.** Customers choose the URLs, and the worker sits next to our databases. Without this check, a customer could make it call them. Hosts in `HTTP_ALLOWED_PRIVATE_HOSTS` are exempt, which is how the demo shop is reachable.

**Tasks are API calls and emails, not shell commands.** Running customers' commands safely needs sandboxing. A new type is a case in `run-task.ts` plus its validation.

**Pipelines cannot be edited yet.** Runs already keep their own copy of the tasks, so adding this will not rewrite history.

## Left out

- **Undoing finished tasks.** If no rider can be found after payment, nobody is refunded automatically. The run shows it as failed. A real food business would add a refund step here.
- **Cancelling a run**, **editing pipelines** and **schedules**.
- **Email verification, password reset and billing.**
- **Storing API keys for HTTP tasks.** They need encrypted storage before customers can use them.
- **Pagination.** The lists show the newest 200 pipelines and 50 runs.
- **Browser tests.** The automated tests cover the server.

## Next steps

1. A task that runs only when another failed, for refunds and alerts.
2. Encrypted secrets, and request signing for webhooks.
3. Metrics for queue depth, task duration and expired leases.
4. Deploy to AWS: API and workers as separate ECS Fargate services, workers scaled on queue depth, ElastiCache for Redis, MongoDB Atlas, and SES for email. More workers already work today with `docker compose up --scale worker=3`.
