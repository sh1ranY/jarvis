// Only explicit WeChat lookups enter private memory. One open tab cannot subscribe
// to another tab's answers. Plain-text message content is always treated as data.
export function isWechatQuery(text){
  const t=String(text||'').normalize('NFKC').trim();
  if(!/微信|we\s*chat|文件传输助手|免打扰群|静音群/i.test(t)){
    if(/邮件|邮箱|飞书|teams|codex|claude|chatgpt|贾维斯|跟你|和你|跟我说|和我说|语音助手|其他平台/i.test(t))return false;
    return /(?:我|昨天|今天|前天|上周|最近|这周|哪天|哪一天|\d月\d{1,2}[号日]).{0,12}(?:和|跟|与)(?:谁|哪些人|哪几个人).{0,5}聊(?:天|了|过|的|什么|啥)/.test(t);
  }
  if(/^(?:帮我|请|给我)?(?:打开|启动|关闭|退出|更新|卸载|安装)(?:一下)?(?:电脑版|手机)?微信[吧。！! ]*$/.test(t))return false;
  if(archiveQuestion(t))return true;
  return /记录|对话|私聊|群聊|免打扰|静音群|文件传输助手|微信里|微信上|微信中|微信的|查|找|看|搜|跟谁|和谁|有谁|谁|消息|信息|说|聊|回|发|收|提到|提过|提及|谈|联系|哪天|哪一天|几号|何时|什么时候|今日|今天|昨天|前天|最近|未读|同步|入库|微信记忆|微信记录|切分|分段|向量化|归档|接入情况|「|“|关键词|search|sent|received|history|messages/i.test(t) ||
    /^(?:我的)?(?:微信|wechat)(?:$|[\s:：])/i.test(t);
}
export const writeRequest=t=>/^(?:请|麻烦|用微信|在微信上?|帮我|替我|给我|贾维斯|[，,。！\s])*(?:给.{1,30}?(?:发送?|转发|回复)|发送|发一|发个|发条|发给|发微信|转发|回复|撤回|删除|清空|标为已读|标记已读)(?!.*(?:说了什么|发的什么|聊了什么|发了什么|过什么|哪天|什么时候|谁发|[几哪]条))/.test(t)||/(?:帮我|替我).{0,16}(?:发送|回复|发一条|发个|发条|转发|撤回|删掉|标为已读)/.test(t);

// Coverage is a request for archive metadata. Quoted words and requests
// about another person's messages must keep their normal retrieval path.
export function archiveQuestion(text){
  const t=String(text||'').normalize('NFKC').replace(/[\s，,。？！!?]/g,'').toLowerCase();
  const id=t.match(/(?:微信|wechat)/);
  if(!id||t.length>100||/[「」“”『』"]|谁|哪一?个群|提过|提到|原话|说过|聊过|聊了|说了|发过|发了|收到|给我发|关键[词字]|搜索|聊天内容|谈过|发给|转发|撤回|清空|删除/.test(t))return false;
  const tail=t.slice(id.index+id[0].length);
  if(!/(?:同步|入库|进库|收录|归档|切分|切好|分段|向量化|补录|索引|记忆|数据|接入|覆盖|档案|存档|记录)/.test(tail))return false;
  if(/(?:同步|入库|进库|收录|归档|切分|切好|分段|向量化|补录|索引|记忆|数据|接入|覆盖|档案|存档)/.test(tail))
    return /(?:状态|情况|进度|范围|怎么样|正常吗?|多少(?:条|个|段|条记录)?|几条|几个片段|到(?:哪[天里]|什么时候|几[点号])了?|到哪了|好了没|完没|没有|了[么吗嘛没]|全不全|完整吗|好没|好了吗|完了|齐了|全了|完整)$/.test(tail);
  return /^(?:的)?(?:聊天)?记录(?:全不全|全了吗|完整吗|齐了吗|覆盖到哪天|范围|都有了吗|都在吗|最[早晚]到哪天)$/.test(tail);
}
