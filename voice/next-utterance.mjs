// These checks use the immediate exchange. A quoted instruction, a missing
// question, or a new room never supplies the authority for an action.
const text=x=>String(x||'').normalize('NFKC').replace(/[\s\p{P}]/gu,'').toLowerCase()
const change=/^(?:(?:先|那|哎|好|等会儿?|等等|停一下|等一下|不对|那个|我(?:刚才)?说错了|我重说|你等等|我先说下|还有|对了|哎呀)){1,4}(?:同桌|室友|同学|同事|哥们|兄弟|学长|学姐|师兄|师姐|爸爸?|妈妈?|姐姐?|哥哥?|小[张李王陈刘])(?:你|咱|先别|麻烦|帮我|把|别|等|去|过来)/
const recording=/^(?:手机|相机|摄像头|镜头|录音|我(?:这边)?(?:的)?(?:手机|相机))(?:已经|还在|正|继续|开始|开着|在|又|正在){0,2}(?:录着|开录|录了|录音了|录像了|录制了)(?:呢|啊|哈|啦|了|哦|吧|各位){0,2}(?:大家好|各位|同学们|观众|兄弟们|哈喽大家|这一期|今天(?:我|咱们)?(?:聊|分享|复盘|讲解|介绍))/
export function otherAudience(t){
    // A stage direction, or an explicit address followed by a person-to-
    // person instruction, stays off the action path even if it quotes "帮我".
    if(/^(?:哎|呃|诶|那个|嗯|喂){0,2}(?:搭档|组长|队长|同桌|室友|舍友|同事|同学|老哥|哥们儿?|班长|师兄|学姐|导演)(?:你|您|咱|我来|我先|我替|我跟你)/.test(t))return '称呼了旁人'
    if(/(?:拍|演|排练|录|念|顺一遍|彩排).{0,8}(?:短剧|宣传片|情景剧|镜头|台词|广告片|小品|旁白|配音).{0,22}(?:念[那这]|导演|语气|台词|你听|你就|你来|我就|我得|我来)/.test(t)&&
       !/能不能帮我(?:改|润色)|帮我(?:改写|润色|分析)|请你(?:分析|评价)|如何(?:设计|实现)/.test(t))return '正在对着镜头讲话'
    // A misheard name can be followed by much stronger second-person
    // evidence. Two cues are necessary. A question about a device is not one.
    if(/^(?:[一-鿿]{0,6})你(?:自己|那[台部个]|手[头里]的|面前的)(?:电脑|笔记本|手机|平板)/.test(t)&&
       /(?:还?开着|开了没|没关|方便|有空|顺手|顺便|给我带|替我|记得|的时候|走之前|回来时).{0,14}(?:开|关|记得|发|帮我|拍|查|带|递|给我|拿)/.test(t)&&
       !/为什么|什么原理|解释|怎么(?:会|回事|用|说)|什么意思|翻译|改写|复述|帮我分析/.test(t))return '对方设备与当面嘱托'
    if(/^(?:爱|唉|嗳|哎|诶|喂)(?:兄弟|哥们儿?|同学|室友|舍友|朋友|老哥|哥|姐|爸|妈)(?:你|待会|等会|一会|先|帮我|明天|下次|把|在吗|过来|别忘|记得|咱俩)/.test(t))return '正在叫别人'
    if(change.test(t))return '称呼了旁人'
    if(recording.test(t))return '正在对着镜头讲话'
}
const prohibited=/[\u201c\u201d「」『』]|(?:他|她|室友|老师|同学|哥们|同桌|同事|朋友|班长|妈妈?|爸爸?|姐姐?|哥哥?|队友|学长|学姐|小[张李王陈刘]|你们|大家|各位|他说|我说|有人|打电话|提醒|通知|记一下|安排|抄|交给|截图|录音|打开|调出|文件|发给|上传|点击|提交|播放|取消|不用|不要|别|等等|算了|停一下|撤回|转述|假设|如果|比如|举例|说的是|叫你|算啦|账号|地址|电话|发出去|分享给|口令|登录|密码)/
const exercise=/^(?:我选|我猜|我觉得应该选|我觉得选|我觉得是|我选的是|答案是|应该选|应该是|我答).{1,13}(?:顺便|接着|然后|那|请|你|麻烦|帮我|给我){0,3}(?:再出|再来|再给我出|换)(?:一道|一题|个|道|一组).{0,24}(?:题|练习)(?:吧|呢|试试|练练)?$/
const rewrite=/(?:这[个段句]|第[一二三四五六七八九十\d]+[段句]|后面[那这]?(?:一|两)?[句段]|开场白|结束语|结尾|原文|开头|这[俩两]句).{0,18}(?:请你?|帮我|能不能|给我|麻烦你)(?:把[这那]?[一二三两]?段|再)?(?:改(?:得|成)?(?:口语|自然|简洁|简短|通俗)|压缩|改写|顺一遍|润色|翻译|解释|梳理|换(?:一)?种说法)/
export function linkedText(request,previous){
    const q=text(request),before=text(previous)
    if(!before||q.length>56||/["'“”「」『』]/.test(request)||prohibited.test(q)||otherAudience(q))return false
    if(exercise.test(q))return /(?:题|练习|测验|考试|练手)/.test(before)
    if(rewrite.test(q))return /(?:写|讲|稿|文章|分享|开场|介绍|读|段|句|论文|发言|翻译|英语|古文)/.test(before)
    return false
}
