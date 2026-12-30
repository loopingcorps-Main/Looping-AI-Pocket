export type OverlayPanel = 'closed' | 'chat' | 'projects' | 'settings' | 'workspace';
export interface OverlayRect {x:number;y:number;width:number;height:number}
export function parseOverlayPanel(value:unknown):OverlayPanel {
  if(value==='closed'||value==='chat'||value==='projects'||value==='settings'||value==='workspace')return value;
  throw new Error('Invalid companion panel');
}
export function validateOverlayOrigin(value:unknown):string {
  if(typeof value!=='string'||!/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(value))throw new Error('Only the authenticated Pocket loopback server is permitted');
  const url=new URL(value);if(!url.port||Number(url.port)>65535||url.origin!==value)throw new Error('Invalid Pocket loopback origin');
  return url.origin;
}
export function overlayBounds(panel:OverlayPanel,area:OverlayRect,prior?:OverlayRect):OverlayRect {
  const requested=panel==='closed'?[192,240]:panel==='projects'?[570,660]:panel==='workspace'?[1240,820]:[840,760];
  const width=Math.min(area.width,requested[0]),height=Math.min(area.height,requested[1]);
  const right=prior?prior.x+prior.width:area.x+area.width-12;
  const bottom=prior?prior.y+prior.height:area.y+area.height-12;
  return {x:Math.max(area.x,Math.min(area.x+area.width-width,right-width)),y:Math.max(area.y,Math.min(area.y+area.height-height,bottom-height)),width,height};
}
