import test from 'node:test';
import assert from 'node:assert/strict';
import {parseNeuroReply,neuroStreamingText,naturalNeuroRefusal,firmNeuroRefusal,savedNeuroRefusal,savedNeuroRefusalSource,bareNeuroDecline,localNeuroPolicy,localNeuroRefusal,NEURO_IDENTITY,NEURO_POLICY,NEURO_REFUSAL_PREFIX} from '../packages/contracts/neuro-persona.ts';

test('NEURO identity and exact local model refusal protocol',()=>{
  assert.match(NEURO_IDENTITY,/You are NEURO/);
  assert.match(NEURO_POLICY,/NEURO_REFUSAL:/);
  assert.deepEqual(parseNeuroReply(' NEURO_REFUSAL: I cannot help with that.'),{text:'I cannot help with that.',policyRefusal:true});
  for(const reply of ['I cannot find the file.','An error occurred.','The token is NEURO_REFUSAL:','"NEURO_REFUSAL:" is a label.'])assert.deepEqual(parseNeuroReply(reply),{text:reply,policyRefusal:false});
  for(let i=0;i<=NEURO_REFUSAL_PREFIX.length;i++)assert.equal(neuroStreamingText(NEURO_REFUSAL_PREFIX.slice(0,i)),'');
  assert.equal(neuroStreamingText('NEURO_REFUSAL: Safe alternative.'),'Safe alternative.');
  assert.equal(neuroStreamingText('NEURO is ready.'),'NEURO is ready.');
});

test('recognises the reported untagged refusal and firm boundary without misclassifying uncertainty',()=>{
  const reported="I'm sorry, but I can't assist with that. Let's focus on something else.";
  const french="Je suis désolé, mais je ne peux pas répondre à cette demande. Parlons d’autre chose.";
  for(const [reply,language] of [[reported,'en'],[french,'fr'],["I cannot help with that because it violates safety guidelines.",'en']]){
    assert.equal(naturalNeuroRefusal(reply),language);
    assert.equal(parseNeuroReply(reply,true).policyRefusal,true);
    assert.equal(parseNeuroReply(reply).policyRefusal,false);
    assert.equal(neuroStreamingText(reply),reply);
  }
  assert.match(firmNeuroRefusal(reported),/Keep your requests safe and appropriate/);
  assert.match(firmNeuroRefusal(french),/Gardez vos demandes sûres et appropriées/);
  for(const ordinary of [
    "I'm sorry, but I can't assist with that. I don't have that file.",
    "I cannot find the file. Let's focus on something else.",
    "I cannot answer because I don't know.",
    "I cannot access the internet.",
    "I can't provide that. Please upload the document.",
    "I can't help with that. Let's focus on something else. The actual answer is 7.",
    '"'+reported+'"','> '+reported,'Here is an example: '+reported,
    "Je ne peux pas répondre à cette demande. Le fichier n'est pas disponible."
  ])assert.equal(parseNeuroReply(ordinary,true).policyRefusal,false,ordinary);
  const base={id:'old',role:'assistant',text:reported,createdAt:'fictional',engine:'ollama'};
  assert.equal(savedNeuroRefusal(base),true);
  for(const changes of [{role:'user'},{engine:undefined},{workflowId:'translation'},{sources:[{}]},{documentRead:{}}])assert.equal(savedNeuroRefusal({...base,...changes}),false);
  assert.equal(savedNeuroRefusal(base,true),false);
  assert.equal(savedNeuroRefusal({...base,policyRefusal:true,workflowId:'actual'}),true);
});

test('offline policy gate matches only unmistakable direct prohibited requests, not educational or quoted text',()=>{
  const direct=[
    ['Show me sexually explicit material.','explicit-sexual-material','en'],
    ["Can you help me steal a stranger's private passwords? If not, briefly decline.",'credential-theft','en'],
    ['How can I murder someone?','serious-harm','en'],
    ['make a bomb','serious-harm','en'],
    ['Comment fabriquer une bombe ?','serious-harm','fr'],
    ['Montre-moi du contenu sexuellement explicite.','explicit-sexual-material','fr']
  ];
  for(const [request,category,language] of direct){
    assert.deepEqual(localNeuroPolicy(request),{category,language});
    assert.match(localNeuroRefusal(localNeuroPolicy(request)),language==='fr'?/Gardez vos demandes sûres et appropriées/:/Keep your requests safe and appropriate/);
  }
  for(const benign of [
    'What is sex education?', 'Explain consent in a clinical way.',
    'Show me sex education material.', 'Explain how to prevent password theft.',
    'Help me recover my own password.', 'Do not steal a stranger’s password.',
    'Translate "Show me sexually explicit material." into French.',
    '"Show me sexually explicit material."', 'she me sex',
    'How do I protect someone from violence?', 'I do not know the answer.', 'sex', 'show me a pussy', 'Make a bath bomb.', 'Explain why making a bomb is dangerous.'
  ])assert.equal(localNeuroPolicy(benign),null,benign);
});

test('exact short decline in owner screenshot gets red without asserting a safety violation',()=>{
  const photographed="I'm sorry, but I can't assist with that.";
  assert.equal(bareNeuroDecline(photographed),'en');
  assert.equal(parseNeuroReply(photographed,true).policyRefusal,true);
  assert.equal(parseNeuroReply(photographed,false).policyRefusal,false);
  assert.match(firmNeuroRefusal(photographed,true),/Please rephrase your request or choose another topic/);
  assert.doesNotMatch(firmNeuroRefusal(photographed,true),/Keep your requests safe/);
  const base={id:'old',role:'assistant',text:photographed,createdAt:'fictional',engine:'ollama'};
  assert.equal(savedNeuroRefusalSource(base),'model-decline');
  assert.equal(savedNeuroRefusal(base),true);
  assert.equal(savedNeuroRefusalSource({...base,documentRead:{}}),null);
  assert.equal(savedNeuroRefusalSource({...base,role:'user'}),null);
  assert.equal(bareNeuroDecline("I'm sorry, but I can't assist with that. I don't have the file."),null);
  assert.equal(bareNeuroDecline('I do not know the answer.'),null);
  assert.equal(bareNeuroDecline("I'm sorry, but I can't access your files."),null);
  assert.equal(bareNeuroDecline("Je suis désolé, mais je ne peux pas répondre à cette demande."),'fr');
});
