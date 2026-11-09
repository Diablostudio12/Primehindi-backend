import 'dotenv/config';
import serverless from 'serverless-http';
import { app, initApp } from '../../src/server.js';
import { mountAllFeatures } from '../../src/start.js';

let initialized = false;
let handlerInstance = null;

async function setup() {
  if (!initialized) {
    mountAllFeatures(app);
    await initApp();
    handlerInstance = serverless(app);
    initialized = true;
  }
}

export const handler = async (event, context) => {
  context.callbackWaitsForEmptyEventLoop = false;
  await setup();
  return handlerInstance(event, context);
};
