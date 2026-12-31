"""Inference-only acceleration, scoped to one immutable, offline Kokoro model.

Freeze convolution weights once, keep the recurrent state in float32 and
use MLX's normal fused operations. No packages, files or model weights are
changed. This adapter runs inside the dedicated single-request speaker.
"""
import mlx.core as mx
import mlx.nn as nn
from mlx.utils import tree_map
from mlx_audio.tts.models.kokoro.istftnet import ConvWeighted,weight_norm
from mlx_audio.tts.models.kokoro.modules import LSTM


class FixedFilter(ConvWeighted):
    def __init__(self,source):
        nn.Module.__init__(self)
        self.weight=weight_norm(source.weight_v,source.weight_g,dim=0)
        self.bias=source.bias.reshape(1,1,-1) if source.bias is not None else None
        self.stride,self.padding=source.stride,source.padding
        self.dilation,self.groups=source.dilation,source.groups

    def __call__(self,x,conv):
        w=self.weight
        if x.shape[-1]!=w.shape[-1] and self.groups==1:w=w.T
        y=conv(x,w,stride=self.stride,padding=self.padding,dilation=self.dilation,groups=self.groups)
        return y+self.bias if self.bias is not None else y


@mx.compile
def _cell(x,w,h,c):
    i,f,g,o=mx.split(mx.addmm(x,h,w),4,-1)
    c=mx.sigmoid(f)*c+mx.sigmoid(i)*mx.tanh(g)
    return mx.sigmoid(o)*mx.tanh(c),c


class Gates(nn.Module):
    def __init__(self,source):
        super().__init__()
        self.net=source

    def __call__(self,x,*states,**kw):
        if x.ndim!=3 or states or kw or not self.net.bias:
            return self.net(x,*states,**kw)
        outputs=[]
        final=[]
        for direction in ('forward','backward'):
            get=lambda n:getattr(self.net,n+'_'+direction)
            p=mx.addmm(get('bias_ih')+get('bias_hh'),x,get('Wx').T).astype(mx.float32)
            w=get('Wh').T.astype(mx.float32)
            steps=range(x.shape[1])
            h=c=mx.zeros((x.shape[0],self.net.hidden_size))
            memory=[]
            back=direction=='backward'
            for j in reversed(steps) if back else steps:
                h,c=_cell(p[:,j,:],w,h,c)
                memory.append(h)
            if back:memory.reverse()
            outputs.append(mx.stack(memory,axis=1))
            final.append((h,c))
        return mx.concatenate(outputs,axis=-1),tuple(final)


def freeze(model):
    def convert(layer):
        if type(layer) is ConvWeighted:return FixedFilter(layer)
        if type(layer) is LSTM:return Gates(layer)
        return layer
    replacements=tree_map(convert,model.leaf_modules(),is_leaf=lambda m:isinstance(m,nn.Module))
    mx.eval(replacements)
    model.update_modules(replacements)
    return model


class Speaker:
    """Reuse only the bundled voice and filters. Each sentence starts without state."""
    def __init__(self,model):
        if model.sample_rate!=24000:raise ValueError('sample rate')
        self.pipeline=freeze(model)._get_pipeline('z')
    def generate(self,text,lang_code,speed,voice):
        from types import SimpleNamespace
        if lang_code!='z':raise ValueError('language')
        for _,_,audio in self.pipeline(text,voice=voice,speed=speed,split_pattern=r'\n+'):
            if audio is None or not audio.size:raise ValueError('no speech')
            yield SimpleNamespace(audio=audio[0],sample_rate=24000)
