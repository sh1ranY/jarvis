// One pending inbox post per frame. The public identifier on the WebSocket is
// an opaque turn id. Receipt challenges have no message, sender or event data.
import {randomUUID} from 'node:crypto';

export function rejectReceipt(s, client=s.client) {
  if(s.receiving?.client===client) s.receiving?.end(false);
}

export function receiveReceipt(s, client, msg) {
  const slot=s.receiving;
  if(!slot || s.client!==client || slot.client!==client ||
      msg.turn!==slot.turn || msg.receipt!==slot.receipt) return false;
  slot.end(!s.hidden && !s.noticeHidden && client.readyState===1);
  return true;
}

export function postNotice(s, turn, text, send, timeout=1800) {
  if(s.receiving || !s.client || s.hidden || s.noticeHidden) return Promise.resolve(false);
  const client=s.client,receipt=randomUUID();
  return new Promise(resolve=>{
    const end = ok=>{
      if (s.receiving?.receipt!==receipt) return;
      clearTimeout(timer);
      s.receiving=null;
      resolve(!!ok);
    };
    const timer=setTimeout(()=>end(false),timeout);
    s.receiving={client,turn,receipt,end};
    try{
      if (!send({t:'reply_done',turn,text,proactive:true,receipt})) end(false);
    }catch{end(false)}
  });
}
