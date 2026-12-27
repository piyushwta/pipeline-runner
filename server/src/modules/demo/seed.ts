import { newId } from '../../platform/db.ts';
import { pipelineInput } from '../pipelines/pipeline-input.ts';
import { Pipelines } from '../pipelines/pipeline-model.ts';

const simulate = (id: string, name: string, dependsOn: string[], durationMs: number, extra: object = {}) => {
  const { failAttempts = 0, ...rest } = extra as { failAttempts?: number };
  return { id, name, dependsOn, type: 'simulate', config: { durationMs, failAttempts }, ...rest };
};

const demos = [
  {
    name: 'Demo: failed tests block deploy',
    tasks: [
      simulate('build', 'Build', [], 2_000),
      simulate('unit-tests', 'Unit tests', ['build'], 3_000, { failAttempts: 5 }),
      simulate('lint', 'Lint', ['build'], 5_000),
      simulate('deploy', 'Deploy', ['unit-tests', 'lint'], 2_000),
      simulate('notify', 'Notify team', ['deploy'], 1_000),
    ],
  },
  {
    name: 'Demo: flaky upload recovers on retry',
    tasks: [
      simulate('extract', 'Extract', [], 2_000),
      simulate('transform', 'Transform', ['extract'], 3_000),
      simulate('upload', 'Upload', ['transform'], 1_500, { failAttempts: 2, maxAttempts: 3 }),
      simulate('report', 'Report', ['upload'], 1_000),
    ],
  },
  {
    name: 'Demo: build, test in parallel, deploy',
    tasks: [
      simulate('build', 'Build', [], 3_000),
      simulate('unit-tests', 'Unit tests', ['build'], 4_000),
      simulate('lint', 'Lint', ['build'], 2_000),
      simulate('e2e', 'End-to-end tests', ['build'], 6_000),
      simulate('deploy', 'Deploy', ['unit-tests', 'lint', 'e2e'], 2_000),
    ],
  },
];

/** Gives a first-time user something to run. Does nothing once any pipeline exists. */
export async function seedDemoPipelines(): Promise<void> {
  if (await Pipelines.exists({})) return;
  const now = Date.now();
  await Pipelines.create(
    demos.map((demo, i) => ({ _id: newId(), createdAt: new Date(now + i), ...pipelineInput.parse(demo) })),
  );
}
