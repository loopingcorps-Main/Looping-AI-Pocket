let token=null,selected=null,snapshot=null,working=false,closed=false;
const el=id=>document.getElementById(id);
const error=text=>{el('alert').hidden=!text;el('alert').textContent=text||'';};
async function api(route,data={},credential=token){
  const response=await fetch('/api/'+route,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+credential},body:JSON.stringify(data)});
  const result=await response.json();if(!response.ok)throw new Error(result.error??'Local request failed');return result;
}
function render(){
  if(!snapshot)return;
  const state=snapshot.inference,ready=state.state==='ready',generating=state.state==='generating';
  const chats=snapshot.chats.conversations; if(!chats.some(chat=>chat.id===selected))selected=chats[0]?.id??null;
  el('model').textContent=snapshot.model;el('engine-state').textContent=state.error??`${state.state} · ${state.acceleration==='cpu'?'CPU inference':state.acceleration==='gpu'?'GPU inference':'Ollama local runtime'}`;
  el('timings').textContent=state.timings.tokensPerSecond!=null?`${state.timings.tokensPerSecond.toFixed(1)} tokens/s`:'';
  el('load').disabled=working||snapshot.busy||ready||generating;el('unload').disabled=working||snapshot.busy||!ready;
  el('new').disabled=working||snapshot.busy;el('send').disabled=working||snapshot.busy||!ready||!selected;el('stop').disabled=!generating;
  el('retry').disabled=working||snapshot.busy||!ready||!selected;el('regenerate').disabled=el('retry').disabled;
  const list=el('chats');list.replaceChildren();for(const chat of chats){const button=document.createElement('button');button.textContent=chat.title;button.className=chat.id===selected?'selected':'';button.onclick=()=>{selected=chat.id;render();};list.append(button);}
  const area=el('conversation'),wasBottom=area.scrollHeight-area.scrollTop-area.clientHeight<100;area.replaceChildren();
  const current=chats.find(chat=>chat.id===selected);
  if(!current||!current.messages.length){const empty=document.createElement('div');empty.className='empty';const title=document.createElement('h2');title.textContent='Your AI, on your USB.';const text=document.createElement('p');text.textContent=ready?'Send your first message.':'Load the verified local model to start.';empty.append(title,text);area.append(empty);}
  function message(role,text,streaming=false){const block=document.createElement('article');block.className='message '+role;const label=document.createElement('span');label.className='role';label.textContent=streaming?'Assistant · streaming':role==='assistant'?'Assistant':'You';const content=document.createElement('div');content.textContent=text;block.append(label,content);if(role==='assistant'&&!streaming){const copy=document.createElement('button');copy.className='quiet copy';copy.textContent='Copy';copy.onclick=()=>navigator.clipboard.writeText(text).catch(()=>error('Clipboard unavailable'));block.append(copy);}area.append(block);}
  for(const item of current?.messages??[])message(item.role,item.text);
  if(generating&&state.conversationId===selected&&state.response)message('assistant',state.response,true);
  if(wasBottom)area.scrollTop=area.scrollHeight;
}
async function refresh(){if(closed||!token)return;try{snapshot=await api('status');render();}catch(cause){error(cause.message);}}
async function perform(route,input={}){working=true;error('');render();try{const result=await api(route,input);if(route==='new')selected=result.conversations[0]?.id??null;return result;}catch(cause){error(cause.message);return null;}finally{working=false;await refresh();}}
el('new').onclick=()=>void perform('new');el('load').onclick=()=>void perform('load');el('unload').onclick=()=>void perform('unload');
el('retry').onclick=()=>void perform('retry',{chat:selected});el('regenerate').onclick=()=>void perform('regenerate',{chat:selected});el('stop').onclick=()=>void api('cancel').then(refresh).catch(cause=>error(cause.message));
el('form').onsubmit=event=>{event.preventDefault();const text=el('prompt').value.trim();if(!text||el('send').disabled)return;el('prompt').value='';void perform('send',{chat:selected,text});};
el('shutdown').onclick=async()=>{if(closed)return;el('shutdown').disabled=true;try{await api('stop');closed=true;error('Local engine stopped. You can close this window and safely eject the USB.');}catch(cause){error(cause.message);el('shutdown').disabled=false;}};
async function start(){try{const grant=location.hash.slice(1);history.replaceState(null,'',location.pathname);if(!grant)throw new Error('Start this test session from the approved local browser launcher.');const session=await api('session',{},grant);token=session.token;await refresh();if(!selected)await perform('new');setInterval(refresh,800);}catch(cause){error(cause.message);}}
void start();
