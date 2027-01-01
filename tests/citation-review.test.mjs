import test from 'node:test';
import assert from 'node:assert/strict';
import {reviewCitations} from '../packages/domain/citation-review.ts';

const source=(label,fileName,locator,text)=>({label,fileName,locator,text,fileId:label,sha256:'a'.repeat(64)});
const evidence=[source('S1','Budget.xlsx','Budget!B1','42'),source('S2','Invoice.pdf','Page 1','Cedar invoice total 42.'),source('S3','Notes.docx','Paragraph 1','Cedar delivery date is 17 May.')];
test('corrects the recorded three-fact low-memory citation permutation using matching source text and cell address',()=>{
  const result=reviewCitations('Fact [S1]: The invoice total is 42. Fact [S2]: The Cedar delivery date is 17 May. Fact [S3]: The Budget cell B1 value is 42.',evidence);
  assert.equal(result.text,'Fact [S2]: The invoice total is 42. Fact [S3]: The Cedar delivery date is 17 May. Fact [S1]: The Budget cell B1 value is 42.');
  assert.match(result.warnings.join(' '),/3 source label/);
});
test('unsupported numeric claims and unknown source labels are not assigned fabricated citations',()=>{
  const result=reviewCitations('Invoice total is 900 [S2]. Unknown [S9].',evidence);
  assert.equal(result.text,'Invoice total is 900 [unverified source]. Unknown [unverified source].');
  assert.match(result.warnings.join(' '),/could not be confidently attributed/);
});
test('recognizes common French document terms in English evidence while preserving exact values',()=>{
  const result=reviewCitations('Le total de la facture Cedar est 42 [S1]. La date de livraison Cedar est le 17 mai [S2].',evidence);
  assert.equal(result.text,'Le total de la facture Cedar est 42 [S2]. La date de livraison Cedar est le 17 mai [S3].');
});
test('does not guess between indistinguishable evidence or relabel translation solely on shared numbers',()=>{
  const duplicate=[...evidence,source('S4','Another.pdf','Page 1','Cedar invoice total 42.')];
  const ambiguous=reviewCitations('Invoice total is 42 [S1].',duplicate);
  assert.match(ambiguous.text,/unverified source/);
  assert.equal(reviewCitations('Cedar cultive 42 tomates [S2].',evidence,true).text,'Cedar cultive 42 tomates [S2].');
});
test('rejects a numerical claim that cannot be supported by its combined sources',()=>{
  const result=reviewCitations('The invoice total is 900 [S1] [S2].',evidence);
  assert.equal(result.text,'The invoice total is 900 [unverified source] [unverified source].');
});
test('handles decimal commas and citations following sentence punctuation',()=>{
  const sources=[source('S1','Budget.xlsx','Budget!B10','Investment amount 12.50'),source('S2','Budget.xlsx','Budget!B1','Investment amount 70')];
  assert.equal(reviewCitations('Le montant de l’investissement est 12,5. [S2]',sources).text,'Le montant de l’investissement est 12,5. [S1]');
  assert.match(reviewCitations('Budget cell B1 value is 12.5 [S1].',sources).text,/unverified source/);
});
test('recognises an exact Markdown line reference without accepting unsupported factual numbers',()=>{
  const sources=[source('S1','briefing.md','Line 3','The fictional Cedar facility code is QUARTZ-728.'),source('S2','briefing.md','Line 1','# Cedar briefing')];
  const correct='The fictional Cedar facility code is QUARTZ-728, as stated in the briefing.md file on line 3. [S1]';
  assert.equal(reviewCitations(correct,sources).text,correct);
  const bracketed=correct.replace('briefing.md file','file [briefing.md]');
  assert.equal(reviewCitations(bracketed,sources).text,bracketed);
  const inverted=correct.replace('the briefing.md file on line 3','line 3 of the Markdown file');
  assert.equal(reviewCitations(inverted,sources).text,inverted);
  assert.match(reviewCitations(correct.replace('QUARTZ-728','QUARTZ-999'),sources).text,/unverified source/);
  assert.match(reviewCitations(correct.replace('line 3','line 9'),sources).text,/unverified source/);
});
