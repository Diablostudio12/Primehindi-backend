import 'dotenv/config';
import serverless from 'serverless-http';
import { app, initApp } from '../../src/server.js';
import { mountAllFeatures } from '../../src/start.js';

let handlerInstance;

export const handler = async (event, context) => {
  if (context) {
    context.callbackWaitsForEmptyEventLoop = false;
  }
  if (!handlerInstance) {
    mountAllFeatures(app);
    await initApp();
    handlerInstance = serverless(app);
  }
  return handlerInstance(event, context);
};
