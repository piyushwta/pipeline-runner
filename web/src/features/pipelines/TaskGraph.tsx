import type { TaskStatus } from '../../../../server/src/contract.ts';

interface GraphTask {
  id: string;
  name: string;
  dependsOn: string[];
  status?: TaskStatus;
}

const WIDTH = 208;
const HEIGHT = 52;
const GAP_X = 48;
const GAP_Y = 16;

/** Puts each task one column after its latest dependency, so tasks sharing a column can overlap. */
function layout(tasks: GraphTask[]): Map<string, { x: number; y: number }> {
  const byId = new Map(tasks.map((task) => [task.id, task]));
  const columns = new Map<string, number>();
  function columnOf(id: string): number {
    const known = columns.get(id);
    if (known !== undefined) return known;
    const column = Math.max(-1, ...byId.get(id)!.dependsOn.map(columnOf)) + 1;
    columns.set(id, column);
    return column;
  }

  const rowsUsed = new Map<number, number>();
  const positions = new Map<string, { x: number; y: number }>();
  for (const { id } of tasks) {
    const column = columnOf(id);
    const row = rowsUsed.get(column) ?? 0;
    rowsUsed.set(column, row + 1);
    positions.set(id, { x: column * (WIDTH + GAP_X), y: row * (HEIGHT + GAP_Y) });
  }
  return positions;
}

/** Expects an acyclic graph whose dependencies all exist. */
export function TaskGraph({ tasks }: { tasks: GraphTask[] }) {
  const positions = layout(tasks);
  const width = Math.max(...[...positions.values()].map(({ x }) => x)) + WIDTH;
  const height = Math.max(...[...positions.values()].map(({ y }) => y)) + HEIGHT;

  return (
    <div className="graph" role="img" aria-label={`Graph of ${tasks.length} tasks and their dependencies`}>
      <div className="graph-canvas" style={{ width, height }}>
        <svg width={width} height={height}>
          {tasks.flatMap((task) =>
            task.dependsOn.map((dependency) => {
              const from = positions.get(dependency)!;
              const to = positions.get(task.id)!;
              const [x1, y1] = [from.x + WIDTH, from.y + HEIGHT / 2];
              const [x2, y2] = [to.x, to.y + HEIGHT / 2];
              const bend = GAP_X / 2;
              return (
                <path
                  key={`${dependency}-${task.id}`}
                  d={`M${x1},${y1} C${x1 + bend},${y1} ${x2 - bend},${y2} ${x2},${y2}`}
                />
              );
            }),
          )}
        </svg>
        {tasks.map(({ id, name, status }) => {
          const { x, y } = positions.get(id)!;
          return (
            <div
              key={id}
              className={`node ${status ?? ''}`}
              style={{ left: x, top: y, width: WIDTH, height: HEIGHT }}
              title={name}
            >
              <span className="node-name">{name || 'Untitled task'}</span>
              {status && <span className="node-status">{status}</span>}
            </div>
          );
        })}
      </div>
    </div>
  );
}
