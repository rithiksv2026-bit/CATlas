export class MoodleError extends Error {
  constructor(public code:string,message:string,readonly upstreamCode?:string, readonly retryAfterAt?:number){super(message);}
}
