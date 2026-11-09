let cachedHandler = null;

exports.handler = async (event, context) => {
  if (context) {
    context.callbackWaitsForEmptyEventLoop = false;
  }
  if (!cachedHandler) {
    const { default: serverless } = await import('serverless-http');
    const { app, initApp } = await import('../../src/server.js');
    const { mountAllFeatures } = await import('../../src/start.js');
    mountAllFeatures(app);
    await initApp();
    cachedHandler = serverless(app);
  }
  return cachedHandler(event, context);
};
