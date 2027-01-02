import {MoodleError} from '../../../src/connectors/moodle/moodleError.js';
import type {MoodleRequest, MoodleResponse} from '../../../src/connectors/moodle/moodleTransport.js';
import {portalFetch, PortalFetchError} from './portalFetch.js';

/** Browser counterpart of src/connectors/moodle/moodleTransport.ts. */
export async function sendMoodleRequest({url, body, contentType, timeout}: MoodleRequest): Promise<MoodleResponse> {
  try {
    const response = await portalFetch(url, {method: body === undefined ? 'GET' : 'POST', body, contentType, timeoutMs: timeout});
    return {status: response.status, headers: response.headers, body: response.body};
  } catch (error) {
    if (error instanceof PortalFetchError && error.code === 'ESIZE') throw new MoodleError('PARSER_ERROR', 'University response exceeded the safe size limit.');
    throw Object.assign(new MoodleError('NETWORK_TIMEOUT', 'University connection failed. Check the network or try again.'), {cause: error});
  }
}
