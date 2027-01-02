import https from 'node:https';
import type {IncomingHttpHeaders} from 'node:http';
import {vtopHttpsAgent} from '../vtop/vtopTransport.js';
import {MoodleError} from './moodleError.js';

export interface MoodleResponse {status:number;headers:IncomingHttpHeaders;body:string}
export interface MoodleRequest {host:string;url:URL;cookies:string[];body?:string;contentType:string;timeout:number}

/** One verified-TLS request. The phone bookmark build replaces this module with bookmark/src/shims/moodleTransport.ts. */
export function sendMoodleRequest({host,url,cookies,body,contentType,timeout}:MoodleRequest):Promise<MoodleResponse> {
  return new Promise<{status:number;headers:IncomingHttpHeaders;body:string}>((resolve,reject)=>{
          let timer:ReturnType<typeof setTimeout>|undefined;
          const stop=()=>{if(timer)clearTimeout(timer);};
          const req=https.request({hostname:host,path:url.pathname+url.search,method:body===undefined?'GET':'POST',
            agent:vtopHttpsAgent,rejectUnauthorized:true,timeout,
            headers:{'User-Agent':'Mozilla/5.0 CATlas/1.0',Accept:'text/html,application/json',Cookie:cookies.join('; '),
              ...(body===undefined?{}:{'Content-Type':contentType,'Content-Length':String(Buffer.byteLength(body))})}},res=>{
            const chunks:Buffer[]=[];let size=0;
            res.on('data',(chunk:Buffer)=>{size+=chunk.length;if(size>4*1024*1024)req.destroy(new Error('RESPONSE_LIMIT'));else chunks.push(chunk);});
            res.on('error',()=>{stop();reject(new MoodleError('NETWORK_TIMEOUT','University response was interrupted.'));});res.on('aborted',()=>{stop();reject(new MoodleError('NETWORK_TIMEOUT','University response was interrupted.'));});
            res.on('end',()=>{stop();resolve({status:res.statusCode||0,headers:res.headers,body:Buffer.concat(chunks).toString('utf8')});});
          });
          timer=setTimeout(()=>req.destroy(new Error('TIMEOUT')),timeout);
          req.once('close',stop);
          req.on('error',error=>{
            stop();
            if(error.message==='RESPONSE_LIMIT'){reject(new MoodleError('PARSER_ERROR','University response exceeded the safe size limit.'));return;}
            const code=(error as NodeJS.ErrnoException).code||'';
            if(['DEPTH_ZERO_SELF_SIGNED_CERT','UNABLE_TO_VERIFY_LEAF_SIGNATURE','CERT_HAS_EXPIRED','ERR_TLS_CERT_ALTNAME_INVALID'].includes(code)||/certificate|ssl|tls/i.test(error.message||'')){
              reject(new MoodleError('TLS_FAILURE','University portal TLS certificate verification failed.'));
              return;
            }
            reject(Object.assign(new MoodleError('NETWORK_TIMEOUT','University connection failed. Check the network or try again.'),{cause:error}));
          });
          req.on('timeout',()=>req.destroy(new Error('TIMEOUT')));req.end(body);
        });
}
