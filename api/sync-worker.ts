import {QueueClient} from '@vercel/queue';
import {runQueuedSync} from '../src/server.js';

export default new QueueClient().handleNodeCallback(runQueuedSync,{
  visibilityTimeoutSeconds:370,
  retry: (_error, message) => {
    const delay = Math.min(110, 5 * message.deliveryCount);
    return {afterSeconds:delay + Math.floor(Math.random() * Math.min(11, delay + 1))};
  },
});
