export const deferred = <Value>() => {
  let resolve = (_value: Value | PromiseLike<Value>) => {};
  let reject = (_reason: Error) => {};
  const promise = new Promise<Value>((accept, fail) => {
    resolve = accept;
    reject = fail;
  });
  return { promise, resolve, reject };
};
