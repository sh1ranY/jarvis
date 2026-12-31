import unittest
import reentry as v
from concurrent.futures import Future
from types import SimpleNamespace
from unittest.mock import AsyncMock
import numpy as np
from mandarin_check import review
from local_asr import Decision

class MarginCheck(unittest.IsolatedAsyncioTestCase):
    async def test_every_original_sample_and_both_full_readings_required(self):
        fast='贾威斯为什么磁铁会吸住铁钉'
        correct='贾维斯'+fast[3:]
        miss='夏维斯'+fast[3:]
        def done(text):
            f=Future();f.set_result(text)
            return f
        sound=np.sin(np.arange(32600)*.17).astype('f4')
        for seen,extra,read,review,leaving,want in [
            (correct,miss,correct,correct,True,correct),(correct,miss,fast,correct,True,''),
            (correct,miss,correct,miss,True,''),(correct,miss,correct,correct,False,''),
            (correct,miss+'啊',correct,correct,True,''),(fast,miss,correct,correct,True,''),
            (correct,miss,correct+'啊',correct,True,''),(correct,miss,correct,correct+'啊',True,'')]:
            queue=[done(extra),done(review)]
            played=[]
            def submit(samples):
                played.append(samples)
                return queue.pop(0)
            hub=SimpleNamespace(recognize_once=AsyncMock(return_value=SimpleNamespace(text=read)))
            actual=await v.confirm(fast,done(seen),SimpleNamespace(submit=submit),sound,hub,'hey jarvis',leaving)
            self.assertEqual(actual,want)
            if len(played)>1:
                self.assertTrue(leaving)
                self.assertTrue(np.array_equal(played[-1],np.pad(sound,(3200,3200))))
                self.assertTrue(np.array_equal(played[-1],hub.recognize_once.await_args.args[0]))
        for q in ['打开练习库','为什么要打开文件','帮我发消息','为什么你没有回应','点击一下地图','打开我的数据板','为什么要付款给他','为什么不打开练习库']:
            self.assertFalse(v.disputed('贾威斯'+q,'贾维斯'+q,'夏维斯'+q))
        self.assertFalse(v.disputed(fast,'“'+correct+'”',miss))
        self.assertFalse(v.disputed('夏维斯'+fast[3:],correct,miss))

class ReturnToConversation(unittest.TestCase):
    def test_never_fix_a_name_from_a_fragment(self):
        for q in ['为什么金属导电','什么是并联电路','打开我的练习库','请打开练习库']:
            f='贾威斯'+q
            p=f.replace('威','维')
            self.assertEqual(v.agreement(f,p,f),p)
            self.assertEqual(v.agreement(f,f,p),p)
            for t in [f,'',None,q,'小维斯'+q,'戴维斯'+q,'贾伟斯'+q,'贾维斯','贾维斯'+q+'再打开地图','他提到'+p]:
                self.assertFalse(v.agreement(f,f,t))
            self.assertFalse(v.agreement('戴维斯'+q,p,p))
            self.assertFalse(v.agreement(f,p,p+'呢'))
            self.assertFalse(v.agreement(f,p,'他说'+p))
    def test_privacy(self):
        for q in ['帮我放首歌','打开我的桌面','进入题库','打开练习库的进度','打开练习库先别开','点击打开练习库','请打开我的邮件','帮我看看文件','为什么你不说话','为什么要转账给我','为什么声音这么小你能调大吗','你能不能看我屏幕','我说贾维斯','为什么小李说打开练习库','为什么别的助手能听懂','打开浏览器','调出课件','删除这些文件','为什么要点击这条链接']:
            self.assertFalse(v.probable('贾威斯'+q),q)
    def test_direction(self):
        def hear(f,a,s,m=''):
            j=Future();j.set_result(s)
            return review(Decision(f,'sensevoice'),j,f,a,m).text
        self.assertEqual(hear('下一服','下一步','下一步'),'下一步')
        for other in ['不要下一步','上一步','下一页','取消','',None]:
            self.assertEqual(hear('下一服',other,'下一步'),'下一服')
            self.assertEqual(hear('下一服','下一步',other),'下一服')
        self.assertEqual(hear('下一服','下一步','下一步','上一部'),'下一服')
