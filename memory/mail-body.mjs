import {readable} from './units.mjs';
export function mailBody(h, passages) {
  const m=h.mail||{};
  let body=passages.map(p=>p.text).join('\n').replace(/\r/g,'').trim();
  // records.mjs 的固定前缀。长段切句时换行会变成空格，句点后也可能多一个空格。
  for (const value of [m.subject||h.title,m.sender,m.address,m.to,m.folder]) {
    if (!value) continue;
    const prefix=[value,value.replace(/([。！？；.!?;])\s*/g,'$1 ').trim()]
      .find(v=>body.startsWith(v) && /\s/.test(body[v.length]));
    if (prefix) body=body.slice(prefix.length).trimStart();
  }
  body=body.replace(/<(style|script)\b[^>]*>[\s\S]*?<\/\1>/gi,'')
    .replace(/<\/?(?:br|p|div|tr|li)\b[^>]*>/gi,'\n').replace(/<[^>\n]+>/g,'')
    .replace(/&nbsp;/gi,' ').trim()
    .replace(/^(?:(?:From(?!:[^\n]*\s+Sent:)|To|Cc|发件人(?=[:：][^\n]*\n收件人)|收件人|抄送)[:：][^\n]*\n\s*)+/i,'')
    .replace(/CAUTION:\s*This email originated outside[^.\n]*(?:\.|$)(?:\s*(?:(?:Please )?do not click|Please exercise caution)[^.]*\.)*/gim,'').trim()
    .replace(/^Check (?:the )?sender address[,.]\s*hover over URLs[,.]?\s*(?:and )?(?:don['’]t|do not) open suspicious email attachments\./i,'').trim();
  const quote=body.search(/(?:^|\s)(?:From:[^\n]*\s+Sent:|On [^\n]{1,300}? wrote:|发件人[:：]|-{3,}\s*Original Message\s*-{3,})/i);
  return readable(quote>0?body.slice(0,quote):body);
}
