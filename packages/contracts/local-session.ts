export class LocalSessionUnavailableError extends Error {
  constructor(){super('The local Pocket session is unavailable. Close this window and reopen Pocket from the USB.');this.name='LocalSessionUnavailableError';}
}
export class LocalSessionClosedError extends Error {
  constructor(){super('Pocket is closed.');this.name='LocalSessionClosedError';}
}
export function isSessionUnavailable(error:unknown):boolean{return error instanceof Error&&error.name==='LocalSessionUnavailableError';}
export function isSessionClosed(error:unknown):boolean{return error instanceof Error&&error.name==='LocalSessionClosedError';}
