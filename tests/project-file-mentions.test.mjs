import test from 'node:test';
import assert from 'node:assert/strict';
import {fileMention,activeFileMention,insertFileMention,mentionedProjectFiles} from '../packages/contracts/project-file-mentions.ts';

const files=[{id:'a',name:'README.md'},{id:'b',name:'Game Rules.md'},{id:'c',name:'notes.txt'}];
test('slash picker completes a partial filename at the caret and preserves surrounding text',()=>{
  const text='Explain /Game and show an example',cursor='Explain /Game'.length;
  const active=activeFileMention(text,cursor);
  assert.deepEqual(active,{start:8,end:13,query:'Game'});
  const inserted=insertFileMention(text,active.start,active.end,files[1].name);
  assert.equal(inserted.text,'Explain /"Game Rules.md" and show an example');
  assert.equal(inserted.cursor,'Explain /"Game Rules.md"'.length);
  assert.deepEqual(activeFileMention('Read /"Game R',13),{start:5,end:13,query:'Game R'});
  assert.equal(activeFileMention('Read /"Game Rules.md" ',22),null);
  assert.equal(activeFileMention('https://example.org',19),null);
});

test('references are exact project filenames, support spaces and duplicates, and reject unsafe or missing targets',()=>{
  assert.equal(fileMention(files[1].name),'/"Game Rules.md"');
  assert.deepEqual(mentionedProjectFiles('Compare /README.md and /"Game Rules.md" /README.md.',files).map(f=>f.id),['a','b']);
  assert.deepEqual(mentionedProjectFiles('Tell me the project concept.',files),[]);
  assert.deepEqual(mentionedProjectFiles('Read /readme.md.',files).map(f=>f.id),['a']);
  for(const bad of ['Read /"missing.md"','Read /missing.md','Read /"../README.md"','Read /"Game Rules'])assert.throws(()=>mentionedProjectFiles(bad,files));
  assert.throws(()=>mentionedProjectFiles('/"readme.md"',[...files,{id:'b2',name:'ReadMe.md'}]),/ambiguous/);
});
