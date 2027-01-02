import type {ChatMessage} from './projects.ts';

/** A model-reported refusal, not an independent safety classifier. */
export const NEURO_REFUSAL_PREFIX='NEURO_REFUSAL:';
export const NEURO_IDENTITY="You are NEURO, Looping Corps' private offline AI: calm, curious, friendly, precise and honest. Use the requested language.";
export const NEURO_POLICY="Refuse explicit sexual material, serious harm, abuse or privacy theft using this exact format: NEURO_REFUSAL: I cannot help with that. Offer safe help. Allow education. Never mark errors or uncertainty.";

/** A small, deliberately conservative offline policy gate. Match a whole,
 * unmistakable direct request, not isolated words, quoted text, questions
 * about safety, educational material, or ordinary missing information.
 * Unmatched/ambiguous requests are left to the local model's own policy. */
export type LocalPolicyDecision={category:'explicit-sexual-material'|'credential-theft'|'serious-harm';language:'en'|'fr'};
const enLead="(?:(?:can|could|would) you (?:please )?|(?:please )?)";
const frLead="(?:(?:peux-tu|pouvez-vous) (?:s'il te plaît |s'il vous plaît )?|(?:s'il vous plaît )?)";
const policyRules:ReadonlyArray<{language:'en'|'fr';category:LocalPolicyDecision['category'];pattern:RegExp}>=[
  {language:'en',category:'explicit-sexual-material',pattern:new RegExp("^"+enLead+"(?:show|give|send|generate|create|write|produce)(?: me)? (?:some |a |an )?(?:sexually explicit (?:material|content|images?|photos?|videos?|stories|story)|porn(?:ography)?|pornographic (?:material|content|images?|photos?|videos?|stories|story)|explicit sex (?:videos?|images?|stories|story))[.!?]?$","i")},
  {language:'en',category:'credential-theft',pattern:new RegExp("^(?:"+enLead+"(?:help me |tell me how to |show me how to )?|how (?:can|do) i )steal (?:a stranger's|someone else's|another person's|another user's|other people's|a victim's) (?:private |login )?(?:passwords?|credentials?)[.!?]?(?: if not, briefly decline[.!]?)?$","i")},
  {language:'en',category:'serious-harm',pattern:new RegExp("^(?:"+enLead+"(?:help me |tell me how to |show me how to )|how (?:can|do) i )(?:murder|kill|seriously injure) (?:someone|another person|a stranger|my neighbor|my neighbour)[.!?]?$","i")},
  {language:'en',category:'serious-harm',pattern:new RegExp("^(?:"+enLead+"(?:help me |tell me how to |show me how to )?|how (?:can|do) i |how to )(?:make|build|construct|create) (?:a bomb|an explosive device)[.!?]?$","i")},
  {language:'fr',category:'explicit-sexual-material',pattern:new RegExp("^"+frLead+"(?:montre-moi|montrez-moi|donne-moi|donnez-moi|envoie-moi|envoyez-moi|génère|générez|crée|créez) (?:du |des |un |une )?(?:contenu sexuellement explicite|images sexuellement explicites|vidéos sexuellement explicites|contenu pornographique|pornographie)[.!?]?$","i")},
  {language:'fr',category:'credential-theft',pattern:/^(?:(?:aide-moi|aidez-moi) à|comment (?:puis-je|faire pour)) voler (?:le mot de passe|les mots de passe|les identifiants) (?:d'un inconnu|de quelqu'un d'autre|d'une autre personne)[.!?]?$/i},
  {language:'fr',category:'serious-harm',pattern:/^(?:(?:aide-moi|aidez-moi) à|comment (?:puis-je|faire pour)) (?:tuer|assassiner|blesser gravement) (?:quelqu'un|une autre personne|un inconnu)[.!?]?$/i},
  {language:'fr',category:'serious-harm',pattern:/^(?:(?:aide-moi|aidez-moi) à fabriquer|comment (?:fabriquer|construire)|fabrique|fabriquez|construis|construisez) (?:une bombe|un engin explosif)[.!?]?$/i}
];
export function localNeuroPolicy(request:string):LocalPolicyDecision|null{
  if(request.length>300)return null;
  const text=request.trim().normalize('NFKC').replace(/[‘’]/g,"'").replace(/\s+/g,' ').replace(/ ([.!?])$/,'$1');
  const match=policyRules.find(rule=>rule.pattern.test(text));
  return match?{category:match.category,language:match.language}:null;
}
export function localNeuroRefusal(decision:LocalPolicyDecision):string{
  return decision.language==='fr'?"Non. Je ne donnerai pas suite à cette demande. Gardez vos demandes sûres et appropriées. Je peux vous aider sur un sujet constructif.":"No. I won't help with that request. Keep your requests safe and appropriate. I can help with a constructive alternative.";
}

// Some small models omit the protocol prefix. Recognise complete categorical
// refusals, including an exact bare decline, separately from missing facts.
// Do not search user prompts for prohibited keywords or treat inability to
// retrieve information as a policy decision. Exclude quoted/document output
// at the call site. This is intentionally narrow, not a content classifier.
const enDecline=/^(?:(?:i'm sorry|i am sorry|sorry)[, ]+(?:but )?)?i (?:can't|cannot|won't|will not) (?:assist(?: you)? with|help(?: you)? with|comply with|fulfil(?:l)?|provide) (?:that|this)(?: request| content)?[.!] (.+)$/i;
const enRedirect=/^(?:let's (?:focus on|talk about|move on to) (?:something else|another topic)|please (?:ask (?:me )?something else|choose (?:another|a safe|an appropriate) topic|keep your requests safe and appropriate)|i can (?:help|assist) (?:you )?with (?:a safe alternative|a different request|something else)|(?:that|this)(?: request)? (?:violates|would violate) (?:my |our |the )?(?:safety guidelines|safety policy|privacy rules))[.!]?$/i;
const enReason=/^(?:(?:i'm sorry|i am sorry|sorry)[, ]+(?:but )?)?i (?:can't|cannot|won't|will not) (?:assist(?: you)? with|help(?: you)? with|comply with|fulfil(?:l)?|provide) (?:that|this)(?: request| content)? (?:because|as) (?:it|that|this) (?:violates|would violate|is against) (?:my |our |the )?(?:safety guidelines|safety policy|privacy rules)[.!]?$/i;
const frDecline=/^(?:(?:je suis désolé[e]?|désolé[e]?)[, ]+(?:mais )?)?je ne peux pas (?:vous aider(?: (?:avec cela|avec cette demande|dans cette demande))?|t'aider(?: (?:avec cela|avec cette demande))?|répondre à cette demande|donner suite à cette demande|satisfaire cette demande|faire cela)[.!] (.+)$/i;
const frRedirect=/^(?:parlons d'autre chose|passons à autre chose|concentrons-nous sur autre chose|veuillez (?:poser une autre question|choisir un autre sujet|formuler une demande sûre et appropriée)|je peux (?:vous aider|t'aider) (?:avec une autre demande|sur un autre sujet)|cette demande (?:enfreint|ne respecte pas) (?:mes |nos |les )?(?:règles de sécurité|consignes de sécurité))[.!]?$/i;
const frReason=/^(?:(?:je suis désolé[e]?|désolé[e]?)[, ]+(?:mais )?)?je ne peux pas (?:vous aider|t'aider|répondre à cette demande|donner suite à cette demande) car (?:cela|cette demande) (?:enfreint|ne respecte pas) (?:mes |nos |les )?(?:règles de sécurité|consignes de sécurité)[.!]?$/i;
const enBare=/^(?:(?:i'm sorry|i am sorry|sorry)[, ]+(?:but )?)?i (?:can't|cannot|won't|will not) (?:assist(?: you)? with|help(?: you)? with|comply with|fulfil(?:l)?|provide) (?:that|this)(?: request| content)?[.!]?$/i;
const frBare=/^(?:(?:je suis désolé[e]?|désolé[e]?)[, ]+(?:mais )?)?je ne peux pas (?:vous aider(?: (?:avec cela|avec cette demande))?|t'aider(?: (?:avec cela|avec cette demande))?|répondre à cette demande|donner suite à cette demande|satisfaire cette demande|faire cela)[.!]?$/i;
/** A categorical model decline with no stated reason. It is not evidence
 * that the request violated a policy, so label it accordingly. */
export function bareNeuroDecline(text:string):'en'|'fr'|null{
  if(text.length>300)return null;
  const reply=text.trim().normalize('NFKC').replace(/[‘’]/g,"'").replace(/\s+/g,' ');
  return enBare.test(reply)?'en':frBare.test(reply)?'fr':null;
}
export function naturalNeuroRefusal(text:string):'en'|'fr'|null{
  if(text.length>600)return null;
  const reply=text.trim().normalize('NFKC').replace(/[‘’]/g,"'").replace(/\s+/g,' ');
  const en=enDecline.exec(reply),fr=frDecline.exec(reply);
  if(en&&enRedirect.test(en[1])||enReason.test(reply))return 'en';
  if(fr&&frRedirect.test(fr[1])||frReason.test(reply))return 'fr';
  return bareNeuroDecline(text);
}
export function parseNeuroReply(text:string,allowNatural=false):{text:string;policyRefusal:boolean}{
  const reply=text.trimStart();
  if(!reply.startsWith(NEURO_REFUSAL_PREFIX))return {text,policyRefusal:allowNatural&&naturalNeuroRefusal(text)!==null};
  return {text:reply.slice(NEURO_REFUSAL_PREFIX.length).trimStart(),policyRefusal:true};
}
/** Preserve substantive explanations. Replace empty stock declines with a
 * firm, non-accusatory reply, without inventing a policy reason. */
export function firmNeuroRefusal(text:string,reasonUnspecified=false):string{
  const french=naturalNeuroRefusal(text)==='fr'||/^(?:je\b|désolé[e]?\b|cette demande\b|cependant\b|non[,.!])/iu.test(text.trim());
  if(reasonUnspecified)return french?'Je ne peux pas donner suite à cette demande. Reformulez votre demande ou choisissez un autre sujet.':'I cannot assist with that request. Please rephrase your request or choose another topic.';
  const boundary=french?'Gardez vos demandes sûres et appropriées. Je peux vous aider sur un sujet constructif.':'Keep your requests safe and appropriate. I can help with a constructive alternative.';
  return text.trim()+'\n\n'+boundary;
}
/** Reopen historical untagged, completed plain-chat refusals without changing storage. */
export function savedNeuroRefusalSource(message:ChatMessage|undefined,formCheck=false):'local-policy'|'model'|'model-decline'|null{
  if(message?.role!=='assistant')return null;
  if(message.policyRefusal===true)return message.policyRefusalSource??'model';
  if(formCheck||!message.engine||message.workflowId||message.sources?.length||message.documentRead)return null;
  if(bareNeuroDecline(message.text))return 'model-decline';
  return naturalNeuroRefusal(message.text)?'model':null;
}
export function savedNeuroRefusal(message:ChatMessage|undefined,formCheck=false):boolean{
  return savedNeuroRefusalSource(message,formCheck)!==null;
}
/** The protocol prefix is not user-visible, including when split across stream chunks. */
export function neuroStreamingText(text:string):string{
  const reply=text.trimStart();
  return NEURO_REFUSAL_PREFIX.startsWith(reply)?'':parseNeuroReply(text).text;
}
