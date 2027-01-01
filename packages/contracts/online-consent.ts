// Only these two explicitly approved capabilities may use the network.
export type OnlineApproval = {action:string;confirmed:true};
export function requireOnlineApproval(value:unknown,action:string):void {
  if(!value||typeof value!=='object'||(value as OnlineApproval).confirmed!==true||(value as OnlineApproval).action!==action)
    throw new Error('Explicit approval for this operation is required / Autorisation explicite requise');
}
