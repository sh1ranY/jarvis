import {codes} from './courses.mjs';
import {parseTopic} from './query.mjs';
// Answer a status question only. Modification requests, course content and
// questions about how to implement chunking stay in their normal routes.
export function catalogQuestion(raw){
 if(typeof raw!=='string'||!raw.trim()||raw.length>120)return null;
 const clean=raw.normalize('NFKC'),q=clean.replace(/[\s\p{P}]/gu,'');
 if(/线上|练习库|studyhub|网课|微信|邮件|发给|提交|上传|批准|发布|部署|删|替换|改动|重新切|重新建|重建|重新同步|帮我(?!查|看|检查|核对|确认).{0,8}(?:导入|同步|切分|重做|补齐|入库)|同步一下|为什么|怎么(?:做|切|分|把|建|导入|同步|用|配置|实现|训练)|原理|算法|是什么意思|请解释|策略|方案|怎么优化|教我|有什么区别|提醒|通知|视频|日程|日历|课表|成绩|考试|题库|错题/i.test(q))return null;
 const explicit=codes(clean);
 const academic=explicit.length>0||/新学期|下学期|课件|讲义|课程材料|课程资料|课程目录/.test(q);
 const system=/资料库|知识库|贾维斯.{0,8}数据库|本机数据库|本地数据库|(?:我的|现在的|现在)数据库|记忆库/.test(q);
 // “What should be added?” is a read-only check. Imperatives and requests
 // for an explanation still follow their ordinary route.
 const assess=/(?:值得|优先|先补|应该补|适合|建议补|建议收|推荐收|最该|最需要|需要我?补|先收哪)/.test(q)
   && /哪些|什么|哪一|哪个|哪几|哪份|还有|有没有|有没|多少|先补|全不全|值不值得|可否|是否|要不要/.test(q)
   && /文件|数据|课程|课件|笔记|讲义|资料|文档|项目|记录|字幕|材料|内容|分段|切分|补录/.test(q)
   && /录入|入库|放进|加进|收录|进库|记进(?:知识库|资料库|数据库|记忆库)|补录|切分|做分段|补进|导入|资料库|知识库|记忆库|优先补/.test(q)
   && !/(?:怎么|值得.{0,4}(?:记入|记进|抄进|放进|加进)(?:我的|个人)?(?:笔记|日记|作业|报告|论文)|值得.{0,4}(?:记住|背诵|复习|学习)|你去|现在去|替我|帮我把|帮我先|把这些|直接(?:帮我)?(?:补|做|加|收|放|导入)|然后.{0,6}(?:把|做|开始)|并(?:导入|补|执行)|解释|翻译|给我写|购买|付款|应该怎么|推荐(?:一本|全网)|网上|搜网|网页|哪种算法|具体内容|怎么用|讲了什么|哪道题|讲的什么)/.test(q);
 const check=/有没有|是否|了没|弄好了|弄好没|全不全|齐不齐|齐了|进了吗|到哪|好了吗|好了没|做完|完了|切完|分完|切好|分好|都.{0,6}了|多少|几(?:份|个|段)|哪些|还有|还没|没进|漏了|缺了|情况|进度|状态|进库了吗|了吗|了么|完没|成功没|悉数|查查|检查|盘点|核对/.test(q)||/[?？]$/.test(clean);
 const target=/切分|分段|分块|切块|切好|切完|分好|入库|进库|进了.{0,5}库|收录|漏收|还没收|同步|索引|向量化|向量建|向量.{0,6}(?:齐|好|完|几|多少|进度|状态)|建库|没进|搜得到了|分了.{0,5}段|切了.{0,5}段/.test(q);
 const fileWords=/课件|笔记|课程资料|讲义|资料库|记忆库|知识库|文件|已收|收录|进库|入库/.test(q);
 if(/(?:哪些|哪几|哪一|什么|多少|哪个|有没有|还有).{0,16}(?:值得|优先|适合|最该)/.test(q)&&!assess)return null;
 if(/(?:现在就|你去|替我|帮我(?:把|先)|直接(?:帮我)?|并|然后)(?:把.{0,12})?(?:补录|收录|导入|入库|同步|切分|放入|加进|放进)/.test(q))return null;
 if(explicit.length&&!assess&&!fileWords&&!/切好|切完|切了.{0,4}段|分好/.test(q)&&!/(?:切分|分段|向量|索引|同步)(?:都|全|做|弄|建|跑|处理|准备|完成|完|好|了吗|情况|状态|进度|弄好)/.test(q))return null;
 if(/(索引|向量|分块|分段|切分)(?:有哪些|有哪几种|有多少种|什么作用|时要注意|的定义|的作用|的区别|是怎么|是干什么)/.test(q))return null;
 if(!assess&&(!check||!target&&!(system&&/弄好|做完|齐了|漏了|放进去/.test(q))||!academic&&!system))return null;
 if(assess&&!academic&&!system&&!/(?:资料库|知识库|记忆库|本机|本地|没.{0,4}切分|没.{0,4}入库|新(?:文件|课件|资料)|补录|值得(?:先|再|优先)?(?:收录|入库)|未切分|没有做切分)/.test(q))return null;
 const extra=assess?{priorities:true}:{};
 if(explicit.length>6)return null;
 if(academic){
   const topic=parseTopic(clean);
   const {unit}=topic;
   if(!explicit.length&&topic.project&&/^(CSCI|ENGR)\d{3}$/.test(topic.project)&&/课件|讲义|入库|收录/.test(q)&&!/下学期|新学期/.test(q))explicit.push(topic.project);
   if(unit&&(explicit.length!==1||!['lecture','week'].includes(unit.kind)||unit.ns?.length>1||unit.n>99))return null;
   if(!unit&&/(?:第.{1,4}[讲节周]|(?:lecture|week|[lw])\d+)/i.test(q))return null;
   return {scope:'courses',codes:explicit,next:!explicit.length&&/下学期/.test(q),unit,...extra};
 }
 return {scope:'library',...extra};
}
