class Bound<Context, Env> {
  readonly stub = true;
  constructor(
    readonly ctx?: Context,
    readonly env?: Env,
  ) {}
}
export class DurableObject<Context, Env> extends Bound<Context, Env> {}
export class WorkerEntrypoint<Context, Env> extends Bound<Context, Env> {}
export class WorkflowEntrypoint {
  readonly stub = true;
}
