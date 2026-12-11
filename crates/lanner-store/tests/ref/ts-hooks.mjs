// Lets node load the Worker's extensionless "./policy" import.
export async function resolve(spec, ctx, next) {
  try { return await next(spec, ctx); }
  catch (e) { if (spec.startsWith(".") && !/\.\w+$/.test(spec)) return next(spec + ".ts", ctx); throw e; }
}
