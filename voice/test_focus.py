"""Previews, consent boundaries and ASR review. No live speaker, network or system API."""
import unittest
from types import SimpleNamespace as Record
from unittest.mock import AsyncMock
import asyncio
import numpy as np
from focus import Preview, topic, corroborated, same_display, terms, settle, reviewable, reviewed_body, library_dispute, framed

class SpeechFocus(unittest.TestCase):
    def test_fragment_can_request_review_but_never_supply_authority(self):
        for raw,full in [('那个你把学习本调出来吧','那个你把学习板调出来吧'),
                         ('后帮我把那个数据板打开吧','然后帮我把那个数据板打开吧')]:
            self.assertTrue(reviewable(raw))
            self.assertFalse(reviewed_body([raw,full,full]))
            self.assertFalse(corroborated(raw,[raw,raw,full]))
            self.assertFalse(corroborated(full,[raw,raw,full]))
            self.assertTrue(corroborated(full,[raw,full,full]))
        for phrase in ['打开学习本','帮我把学习本打开吧','你把学习班调出来吧',
                       '后帮我打开计算器','他说你把学习本调出来吧','稍后帮我把数据板打开',
                       '后帮我把数据盘打开','小王，你把学习本调出来吧','他让我给你打开待办面板']:
            self.assertFalse(reviewable(phrase),phrase)

    def test_task_noun_in_complete_question_only(self):
        raw='你可以把代办面板给我打开吗？'
        self.assertEqual(terms(raw),raw.replace('代办','待办'))
        for x in ('同学说'+raw,'不要把代办面板打开',raw+'然后发给他','文件名是代办面板',
                  '你可以把代办面板给我打开吗这句话怎么说','喂，'+raw):
            self.assertEqual(terms(x),x)

    def test_polite_panel_questions_keep_the_object_and_polarity(self):
        for text,kind in [('那个，你能不能把我那个数据板调出来？','board'),('然后你把我的数据板打开','board'),('呃，可以帮我打开学习面板吗','study'),('我想看一下我的数据板','board'),('你可不可以把注意力面板打开','attention')]:
            self.assertEqual(topic(text,standby=True,final=True),kind,text)
            self.assertTrue(corroborated(text,[text,text]))
        target='你能不能把数据板打开'
        for t in ['你不能把数据板打开','你能不能不要把数据板打开','那个你可不可以别把数据板打开','你们把数据板打开','然后他说你能不能把数据板打开','我跟同学说然后帮我打开数据板','麻烦你帮他把学习板打开','然后把我的数据板打开这句话怎么翻译']:
            self.assertFalse(topic(t,standby=True,final=True),t)
            self.assertFalse(corroborated(target,[target,t]))
        for obj in ['数据表','数据库','数据盘','学习板','那个计算器','软件数据版']:
            self.assertFalse(corroborated(target,[target,target.replace('数据板',obj)]))
        self.assertFalse(corroborated('然后打开计算器',['然后打开计算器','打开计算器']))

    def test_mishearing_a_panel_can_trigger_local_review_but_never_cast_a_vote(self):
        noisy='你能不能把我那个数据挽掉出来'
        heard='你能不能把我那个数据板调出来'
        self.assertTrue(reviewable(noisy))
        self.assertFalse(topic(noisy,standby=True,final=True))
        self.assertFalse(reviewed_body([noisy,heard,heard]))
        self.assertTrue(corroborated(heard,[noisy,heard,heard]))
        self.assertFalse(corroborated(heard,[noisy,noisy,heard]))
        self.assertFalse(corroborated(noisy,[noisy,noisy,heard]))
        focus='你可不可以把注意力面板调出来'
        self.assertTrue(corroborated(focus,[focus,focus,focus.replace('调','掉')]))
        self.assertFalse(corroborated(focus,[focus,focus,focus.replace('可不可以','不可以')]))
        self.assertFalse(corroborated(heard,[noisy,'你能不能把学习板调出来',heard]))
        for t in ['数据表','数据盘','数据库','数据本','学习班','数据包','数据线','数据卡']:
            self.assertFalse(reviewable(noisy.replace('数据挽',t)))
        for t in ['小王，'+noisy,'她问'+noisy,noisy+'发给我','你不能把我那个数据挽掉出来',noisy+'然后打开学习板']:
            self.assertFalse(reviewable(t))
        self.assertEqual(terms('然后，帮我打开一下代半面板。'),'然后，帮我打开一下待办面板。')
        self.assertEqual(terms('打开代办面板的内容并发送。'),'打开代办面板的内容并发送。')

    def test_separate_name_arms_a_visual_cue_only_for_the_next_question(self):
        for clause,key in [('今天微信','messages'),('我最近的学习','study'),('这周考试','deadlines'),('还有多久考试','deadlines'),('现在伦敦几点','today'),('今天是几月','today')]:
            self.assertEqual(topic(clause,invited=True),key,clause)
            self.assertFalse(topic(clause,standby=True,final=True,invited=True),clause)
        for clause in ['小杨今天微信','今天微信给他发条消息','我刚才说今天微信','不要查今天微信','你们的学习情况','我在打电话','别播放音乐']:
            self.assertFalse(topic(clause,invited=True),clause)
        preview=Preview()
        preview.invited_until=51
        preview.start(50)
        self.assertTrue(preview.invited)
        preview.start(50.4)
        self.assertFalse(preview.invited)
    def test_phrase_and_term(self):
        self.assertEqual(terms('帮我打开代办面板'),'帮我打开待办面板')
        self.assertEqual(terms('项量切分是怎么做的'),'向量切分是怎么做的')
        for original in ['新建代办面板','发送项量切分','把文件名改成项量切分','我去代办业务','项链','我不要改像量切分']:
            self.assertEqual(terms(original),original)
        self.assertEqual(topic('你把我的数据板',standby=True),'board')
        self.assertEqual(topic('你把我的数据板打开',standby=True,final=True),'board')
        for text in ['数据板','老师让我打开数据板','你别打开数据板','不要切到计算器','帮我发给他','打开微信给他发消息','今天通话的时候打开数据板','微信新消息']:
            self.assertFalse(topic(text,standby=True,final=True),text)
    def test_do_not_turn_sounds_like_a_name_into_a_wake(self):
        for t in ['蒋维斯','小维斯打开学习面板','贾威斯打开计算器','老师说贾维斯打开数据板','乔维斯播放音乐','蒋维斯我不需要打开数据板']:
            self.assertFalse(reviewable(t),t)
        a='蒋维斯打开数据板'
        b='贾维斯打开数据版'
        self.assertEqual(reviewed_body([a,b,'jarvis，打开数据板。']),'打开数据板')
        self.assertEqual(reviewed_body([a,a,'']),'')
        self.assertEqual(reviewed_body([a,a,'贾维斯打开学习面板']),'')
        for contrary in ['打开学习面板','打开计算器','关闭数据板','先别打开','小爱同学打开数据板','打开文件','要不要取消','我说的是她','别给我开']:
            self.assertEqual(reviewed_body([a,b,contrary]),'',contrary)
    def test_same_acoustic_edges_without_clipping_a_quiet_first_syllable(self):
        src=np.linspace(1e-8,.6,6400,dtype=np.float32)
        for n in (0,90,512,1030,1536,2400):
            pcm=np.pad(src,(n,1024))
            out=framed(pcm,2,True)
            np.testing.assert_array_equal(out[-(len(src)+2560):-2560],src)
            self.assertTrue(np.all(out[-2560:]==0))
            self.assertGreaterEqual(len(out)-len(src)-2560,min(n,512))
            self.assertIs(framed(pcm,5,True),pcm)
            np.testing.assert_array_equal(framed(pcm,2,False)[:len(pcm)],pcm)
    def test_more_distant_sound_needs_two_full_literal_independent_votes(self):
        fast='蔡维斯你把我的数据班打开'
        match='贾维斯你把我的数据板打开'
        self.assertTrue(reviewable(fast))
        self.assertEqual(reviewed_body([fast,match,match.replace('板','版')]),'你把我的数据板打开')
        for other in ['',fast,'乔维斯你把我的数据板打开','贾维斯你把我的数据盘打开','你把我的数据板打开','贾维斯你别把我的数据板打开',match+'然后打开文件']:
            self.assertFalse(reviewed_body([fast,match,other]))
        for phrase in ['戴维斯你把我的数据班打开','小维斯你把我的数据板打开','蔡维斯你把我的数据盘打开','蔡维斯你把我的音乐打开','室友说'+fast]:
            self.assertFalse(reviewable(phrase))
        q='乔维斯你知道谁给你做的像量气氛吗'
        b='乔维斯你知道谁给你做的项量切分吗'
        c='贾维斯，你知道谁给你做的向量切分吗'
        self.assertEqual(reviewed_body([q,b,c]),'你知道谁给你做的向量切分吗')
        self.assertFalse(reviewed_body([q,b,b]))
        self.assertFalse(reviewed_body([q,b,c.replace('切分','数据库')]))
    def test_return_requires_full_literal_call_twice(self):
        from focus import confirmed_call
        fast='蒋维斯你把我的数据本打开'
        q='贾维斯你把我的数据板打开'
        self.assertTrue(confirmed_call((fast,q,q.replace('板','版'))))
        for wrong in ('', '贾维斯', '戴维斯你把我的数据板打开', '你把我的数据板打开',
                      q.replace('数据板','数据盘'),q.replace('数据','学习'),
                      q+'然后删除', '同学说'+q, '不要'+q, '帮我转达'+q):
            self.assertFalse(confirmed_call((fast,q,wrong)),wrong)
            self.assertFalse(confirmed_call((fast,wrong,q)),wrong)
        for opening in ('你把我的数据本打开','你帮我打开数据板','同学说'+q,'小李帮我打开数据板','戴维斯你把我的数据板打开'):
            self.assertFalse(confirmed_call((opening,q,q)),opening)
        for detail in ('启动播放器','发给小王','播放一首歌','帮我打开计算器'):
            self.assertFalse(confirmed_call(('蒋维斯'+detail,'贾维斯'+detail,'贾维斯'+detail)))

    def test_fast_path_requires_whole_command(self):
        self.assertTrue(same_display('打开数据板','打开数据版'))
        for x in ['不要打开数据板','转发给他','打开数据包','打开学习板','算了']:
            self.assertFalse(same_display('打开数据板',x))
        self.assertTrue(corroborated('打开数据板', ['贾维斯打开数据板','打开数据版','']))
        self.assertFalse(corroborated('打开数据板',['打开数据板','打开日历','']))
        self.assertFalse(corroborated('打开数据板',['打开数据板','打开数据版','先别开']))
    def test_risky_commands_are_never_accelerated_by_a_noun(self):
        opts=dict(safe=True,interrupted=False,automatic=False,addressed=True)
        self.assertEqual(settle('打开数据板',850,**opts),160)
        for q in ['打开播放器','打开日历','打开这份课件','刚才别打开数据板','先不打开学习面板','我发给你学习面板']:
            self.assertEqual(settle(q,850,**opts),850,q)
        for change in [dict(interrupted=True),dict(safe=False)]:
            self.assertEqual(settle('打开学习面板',850,**{**opts,**change}),850)
    def test_unaddressed_short_request_has_a_correction_window(self):
        opts=dict(safe=True, interrupted=False, automatic=True, addressed=False)
        for phrase in ('打开数据板', '把学习板打开', '显示待办面板'):
            self.assertGreaterEqual(settle(phrase, 480, **opts), 832)
            self.assertGreaterEqual(settle(phrase, 950, **opts), 950)
        self.assertEqual(settle('你把我的数据板打开',850,**opts),384)
        self.assertEqual(settle('打开数据板',850,**{**opts,'automatic':False,'addressed':True}),160)
        self.assertEqual(settle('打开播放器',950,**opts),950)

    def test_topic_hint_lifetime_and_disagreement(self):
        p=Preview()
        p.accepted('你的知识库怎么更新',10)
        self.assertEqual(p.library_until,0)
        p.enabled=True
        p.accepted('你知道谁给你做的向量切分吗',10)
        self.assertEqual(p.library_until,40)
        self.assertNotIn('向量切分',str(vars(p)))
        p.accepted('好下一件事',14)
        self.assertEqual(p.library_until,0)
        p.hold(25)
        p.start(29);self.assertTrue(p.is_tail)
        p.start(32);self.assertFalse(p.is_tail)
        a='我就想知道之前的香料是谁给你切的'
        b=a.replace('香料','项链')
        self.assertEqual(library_dispute(a,b),a.replace('香料','向量'))
        for other in [a,'我先打个电话','你说的是向量吗',b+'打开日历','请问他是谁','请把项链发给我']:
            self.assertFalse(library_dispute(a,other))
        for q in ['给我打开香料文件','给她发香料','香料是谁切的你发一下','老师说香料是谁切的','这盘香料怎么切的','这根项链怎么买的','香料是谁送的']:
            self.assertFalse(library_dispute(q,q.replace('香料','项链')),q)

class NoLeak(unittest.IsolatedAsyncioTestCase):
    async def test_preview_keeps_only_a_category_and_abandons_old_session(self):
        async def decode(*args):return Record(text='你帮我打开我的数据板')
        p=Preview()
        hub=Record(get_config=lambda:{},quick_asr=asyncio.Lock(),recognize_once=decode,to_brain=AsyncMock())
        s=Record(hub=hub,_closed=False,_utt='u',sid='1',_in_speech=True,_soft_started=False,_sealed=False,
                 _silence=0,_chunks=[np.zeros(512)],_match=lambda t:(False,False,False),state='standby')
        async def probe():await p._peek(s,'u',p.epoch,lambda:[])
        await probe();p.enabled=True
        await probe();hub.to_brain.assert_not_called()
        p.direct=True
        await probe()
        hub.to_brain.assert_awaited_once_with(dict(t='cue',session='1',utt='u',kind='board',apps=[],named=False))
        hub.to_brain.reset_mock()
        p.clear()
        async def stale(*args):
            p.clear()
            return await decode()
        hub.recognize_once=stale
        await probe()
        hub.to_brain.assert_not_called()
