from pathlib import Path
import ctypes, wave, array, math
import numpy as np
from PIL import Image, ImageEnhance
import espeakng_loader

root=Path(__file__).resolve().parent.parent
assets=root/'assets'
# A local, free Pexels image is used only for the bundled demonstration.
image=Image.open(assets/'demo-cover.jpg').convert('RGB')
image=image.crop((0,300,1600,1200)).resize((1280,720),Image.Resampling.LANCZOS)
image=ImageEnhance.Color(image).enhance(.82)
image=ImageEnhance.Brightness(image).enhance(.84)
image.save(assets/'demo-cover-landscape.jpg',quality=91)

lib=espeakng_loader.load_library()
lib.espeak_Initialize.argtypes=[ctypes.c_int,ctypes.c_int,ctypes.c_char_p,ctypes.c_int]
lib.espeak_Initialize.restype=ctypes.c_int
lib.espeak_SetVoiceByName.argtypes=[ctypes.c_char_p]
lib.espeak_SetVoiceByName.restype=ctypes.c_int
lib.espeak_SetParameter.argtypes=[ctypes.c_int,ctypes.c_int,ctypes.c_int]
lib.espeak_SetParameter.restype=ctypes.c_int
CB=ctypes.CFUNCTYPE(ctypes.c_int,ctypes.POINTER(ctypes.c_short),ctypes.c_int,ctypes.c_void_p)
lib.espeak_SetSynthCallback.argtypes=[CB]
lib.espeak_Synth.argtypes=[ctypes.c_void_p,ctypes.c_size_t,ctypes.c_uint,ctypes.c_int,ctypes.c_uint,ctypes.c_uint,ctypes.c_void_p,ctypes.c_void_p]
lib.espeak_Synth.restype=ctypes.c_int
lib.espeak_Synchronize.restype=ctypes.c_int
rate=lib.espeak_Initialize(1,0,str(Path(espeakng_loader.get_data_path()).parent).encode(),0)
lib.espeak_SetVoiceByName(b'pt-br')
lib.espeak_SetParameter(1,165,0)
lib.espeak_SetParameter(2,95,0)
chunks=[]
@CB
def callback(wav,n,events):
    if n>0 and wav:
        chunks.append(ctypes.string_at(wav,n*2))
    return 0
lib.espeak_SetSynthCallback(callback)
phrases=[
 'Olá! Este é o Corta Rápido, seu editor de vídeo focado em cortes.',
 'Você pode remover pausas automaticamente e manter só o que importa.',
 'Quer deixar uma parte mais dinâmica? Marque o trecho e ative cortes rápidos.',
 'A linha do tempo mostra cada corte. Você decide o que fica.',
 'Agora é só exportar e compartilhar. Simples assim!'
]
result=np.zeros(int(rate*24),dtype=np.int16)
for i,text in enumerate(phrases):
    chunks.clear()
    data=text.encode('utf-8')
    lib.espeak_Synth(data,len(data)+1,0,1,0,1,None,None)
    lib.espeak_Synchronize()
    raw=b''.join(chunks)
    samples=np.frombuffer(raw,dtype='<i2').astype(np.float64)
    target=int(rate*4.0)
    if len(samples)>target:
        samples=np.interp(np.linspace(0,len(samples)-1,target),np.arange(len(samples)),samples)
    if len(samples)>0:
        samples*=min(1,25000/max(np.max(np.abs(samples)),1))
        fade=min(int(rate*.035),len(samples)//2)
        if fade:
            samples[:fade]*=np.linspace(0,1,fade)
            samples[-fade:]*=np.linspace(1,0,fade)
    start=int(rate*(.25+i*4.8))
    end=min(start+len(samples),len(result))
    result[start:end]=samples[:end-start].astype(np.int16)
    print(i,round(len(samples)/rate,2),round(start/rate,2))
with wave.open(str(assets/'demo.wav'),'wb') as out:
    out.setnchannels(1); out.setsampwidth(2); out.setframerate(rate); out.writeframes(result.tobytes())

# App icon: deliberately simple and recognizable at 16px.
from PIL import ImageDraw
size=256
icon=Image.new('RGBA',(size,size),(0,0,0,0))
d=ImageDraw.Draw(icon)
d.rounded_rectangle((8,8,248,248),radius=58,fill='#111111',outline='#f5f5f5',width=4)
# scissors, drawn as two white rings and crossed blades
for center in [(83,169),(83,87)]:
    d.ellipse((center[0]-22,center[1]-22,center[0]+22,center[1]+22),outline='white',width=12)
d.line((101,100,185,174),fill='white',width=13)
d.line((101,156,185,82),fill='white',width=13)
d.ellipse((118,122,130,134),fill='white')
icon.save(assets/'icon.png')
icon.save(root/'build-resources/icon.ico',sizes=[(256,256),(128,128),(64,64),(48,48),(32,32),(16,16)])
