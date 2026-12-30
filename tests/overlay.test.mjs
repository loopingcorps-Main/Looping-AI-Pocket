import test from 'node:test';
import assert from 'node:assert/strict';
import {overlayBounds,parseOverlayPanel,validateOverlayOrigin} from '../packages/contracts/overlay.ts';

test('native shell accepts only canonical local loopback origins and known geometry commands',()=>{
  assert.equal(validateOverlayOrigin('http://127.0.0.1:62000'),'http://127.0.0.1:62000');
  for(const invalid of ['https://127.0.0.1:8080','http://localhost:1234','http://127.0.0.1:8080/path','http://127.0.0.1:8080@evil.example','http://127.0.0.1:65536','http://127.0.0.1:80',null])assert.throws(()=>validateOverlayOrigin(invalid));
  for(const mode of ['closed','chat','projects','settings','workspace'])assert.equal(parseOverlayPanel(mode),mode);
  for(const invalid of [null,'fullscreen',{x:1},'shell'])assert.throws(()=>parseOverlayPanel(invalid));
});
test('companion window geometry remains inside the work area, including secondary monitors and tiny displays',()=>{
  for(const area of [{x:0,y:0,width:1920,height:1040},{x:-1440,y:50,width:1440,height:850},{x:500,y:-400,width:300,height:250}]){
    const closed=overlayBounds('closed',area);
    assert.ok(closed.width<=192&&closed.height<=240);
    for(const panel of ['closed','chat','projects','settings','workspace']){
      const r=overlayBounds(panel,area,closed);
      assert.ok(r.x>=area.x&&r.y>=area.y&&r.x+r.width<=area.x+area.width&&r.y+r.height<=area.y+area.height);
    }
  }
});
