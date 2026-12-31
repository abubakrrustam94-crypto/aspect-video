# Генератор музыки и звуков для сайта (vendor/music, vendor/sounds). Запуск: python3 tools/gen-sounds.py; результаты в /tmp/gen. Лицензия результатов CC0.
import numpy as np, subprocess, os
from scipy.signal import butter, lfilter
SR=48000
rng=np.random.default_rng(7)
def t(d): return np.arange(int(d*SR))/SR
def env(n,a,d,s,r,total=None):
    # ADSR over n samples
    e=np.ones(n)
    a_n=max(1,int(a*SR)); d_n=int(d*SR); r_n=max(1,int(r*SR))
    e[:a_n]=np.linspace(0,1,a_n) if a_n<n else np.linspace(0,1,n)
    if d_n>0 and a_n+d_n<n: e[a_n:a_n+d_n]=np.linspace(1,s,d_n); e[a_n+d_n:]=s
    elif a_n<n: e[a_n:]=s if d_n>0 else 1
    if r_n<n: e[-r_n:]*=np.linspace(1,0,r_n)
    return e
def lp(x,f,o=2): b,a=butter(o,f/(SR/2),'low'); return lfilter(b,a,x)
def hp(x,f,o=2): b,a=butter(o,f/(SR/2),'high'); return lfilter(b,a,x)
def bp(x,f1,f2,o=2): b,a=butter(o,[f1/(SR/2),f2/(SR/2)],'band'); return lfilter(b,a,x)
def mf(n): return 440*2**((n-69)/12)
def put(buf,x,start):
    i=int(start*SR); 
    if i>=len(buf): return
    j=min(len(buf),i+len(x)); buf[i:j]+=x[:j-i]
def saw(f,d):
    tt=t(d); return 2*((tt*f)%1)-1
def pad(freqs,d,a=0.4,r=0.8,bright=1500):
    x=np.zeros(int(d*SR)); tt=t(d)
    for f in freqs:
        for det in (-0.004,0,0.004):
            x+=lp(saw(f*(1+det),d),bright)*0.2
    return x*env(len(x),a,0,1,r)
def pluck(f,d=1.0,dec=4.0):
    tt=t(d); x=sum(np.sin(2*np.pi*f*k*tt)/k**1.5*np.exp(-tt*dec*(1+0.4*k)) for k in range(1,7))
    return x*np.minimum(1,tt/0.004)*0.5
def epiano(f,d=1.5):
    tt=t(d); idx=2.0*np.exp(-tt*3)
    m=np.sin(2*np.pi*f*tt)*idx
    x=np.sin(2*np.pi*f*tt+m)*np.exp(-tt*1.6)+0.3*np.sin(2*np.pi*f*2*tt)*np.exp(-tt*4)
    return x*np.minimum(1,tt/0.005)*0.45
def bell(f,d=3.0):
    tt=t(d); x=0
    for r,a,dd in ((1,1,1.0),(2.76,.5,1.6),(5.4,.3,2.5),(8.93,.15,3.5)): x=x+a*np.sin(2*np.pi*f*r*tt)*np.exp(-tt*dd)
    return x*0.35*np.minimum(1,tt/0.002)
def kick(d=0.4):
    tt=t(d); f=45+90*np.exp(-tt*25); ph=2*np.pi*np.cumsum(f)/SR
    return np.sin(ph)*np.exp(-tt*9)*0.95
def tom(f0,d=0.6):
    tt=t(d); f=f0*(1+0.6*np.exp(-tt*18)); ph=2*np.pi*np.cumsum(f)/SR
    return np.sin(ph)*np.exp(-tt*6)*0.8
def hat(d=0.06,open_=False):
    d=0.25 if open_ else d; n=rng.standard_normal(int(d*SR)); x=hp(n,7000)
    return x*np.exp(-t(d)*(14 if open_ else 70))*0.25
def snare(d=0.25):
    tt=t(d); n=hp(rng.standard_normal(len(tt)),1500)*np.exp(-tt*22)*0.5; b=np.sin(2*np.pi*190*tt)*np.exp(-tt*25)*0.5
    return n+b
def clap(d=0.25):
    tt=t(d); n=bp(rng.standard_normal(len(tt)),900,3500); e=sum(np.exp(-np.maximum(0,tt-k*0.012)*60)*(tt>=k*0.012) for k in range(3))
    return n*e*0.45*np.exp(-tt*8)
def bass(f,d,dec=0):
    x=lp(saw(f,d),380,2)*0.55; return x*env(len(x),0.01,0.05,0.8,0.08)
def reverb(x,size=1.4,mix=0.25,loop=True):
    # circular reverb: multi-tap decaying noise impulse, via FFT (circular => seamless loop)
    n=len(x); L=int(size*SR); ir=np.zeros(n)
    nz=rng.standard_normal(L)*np.exp(-np.arange(L)/SR*(5.5/size)); nz=lp(nz,6000,1)
    ir[:L]=nz; ir/=np.sqrt(np.sum(ir**2))
    y=np.fft.irfft(np.fft.rfft(x)*np.fft.rfft(ir),n)
    return x*(1-mix*0.5)+y*mix*1.4
def stereo(m,wide=0.012):
    d=int(wide*SR); r=np.roll(m,d); l=np.roll(m,-d//2)
    return np.stack([l,r],1)
def norm(st,target=-18.0):
    rms=np.sqrt(np.mean(st**2)); g=10**(target/20)/max(rms,1e-6); y=st*g
    pk=np.max(np.abs(y)); 
    if pk>0.92: y=np.tanh(y*0.9)/np.tanh(0.9)*0.9 if pk>1.3 else y*(0.92/pk)
    return y
def save(name,st,kbps=96):
    pcm=(np.clip(st,-1,1)*32767).astype('<i2')
    open('/tmp/gen/%s.raw'%name,'wb').write(pcm.tobytes())
    subprocess.run(['ffmpeg','-v','error','-y','-f','s16le','-ar',str(SR),'-ac','2','-i','/tmp/gen/%s.raw'%name,'-codec:a','libmp3lame','-b:a','%dk'%kbps,'/tmp/gen/%s.mp3'%name],check=True)
    os.remove('/tmp/gen/%s.raw'%name)
CH={'Am':[57,60,64],'F':[53,57,60],'C':[48,52,55],'G':[55,59,62],'Dm':[50,53,57],'Bb':[46,50,53],'Dm7':[50,53,57,60],'G7':[43,47,50,53],'Cmaj7':[48,52,55,59],'Am7':[57,60,64,67]}
def beat_len(bpm): return 60/bpm
# 1 calm
def calm():
    bpm=70; bl=beat_len(bpm); bars=16; D=bars*4*bl; buf=np.zeros(int(D*SR))
    prog=['Am','F','C','G']
    for b in range(bars):
        c=prog[(b//2)%4]; s=b*4*bl
        if b%2==0: put(buf,pad([mf(n) for n in CH[c]],8*bl,a=0.8,r=1.2,bright=1100)*0.6,s)
        notes=[CH[c][0]+12,CH[c][1]+12,CH[c][2]+12,CH[c][1]+12]
        for k in range(8): put(buf,pluck(mf(notes[k%4]+(12 if k%8==7 else 0)),1.2,3.5)*0.5,s+k*bl/2)
    return buf
def upbeat():
    bpm=120; bl=beat_len(bpm); bars=16; D=bars*4*bl; buf=np.zeros(int(D*SR))
    prog=['C','G','Am','F']
    for b in range(bars):
        c=prog[(b//1)%4]; s=b*4*bl; root=CH[c][0]
        for k in range(4): put(buf,kick()*0.9,s+k*bl)
        for k in range(8): put(buf,hat(open_=(k%2==1))*(0.6 if k%2 else 0.9),s+k*bl/2)
        for k in (1,3): put(buf,clap()*0.8,s+k*bl)
        for k in range(8): put(buf,bass(mf(root-12+(7 if k%4==3 else 0)),bl/2*0.9),s+k*bl/2)
        for k in (0.5,1.5,2.5,3.5): put(buf,pluck(mf(CH[c][1]+12),0.4,8)*0.5+pluck(mf(CH[c][2]+12),0.4,8)*0.4,s+k*bl)
    return buf
def lofi():
    bpm=80; bl=beat_len(bpm); bars=16; D=bars*4*bl; buf=np.zeros(int(D*SR))
    prog=['Dm7','G7','Cmaj7','Am7']
    for b in range(bars):
        c=prog[b%4]; s=b*4*bl
        for i,n in enumerate(CH[c]): put(buf,epiano(mf(n+12),2.8*bl)*0.6,s+i*0.02)
        put(buf,epiano(mf(CH[c][0]+12+ (7 if b%2 else 12)),1.2)*0.5,s+2.5*bl)
        put(buf,kick()*0.8,s); put(buf,kick()*0.55,s+2.5*bl*1.0+0.03)
        put(buf,snare()*0.6,s+bl+0.02); put(buf,snare()*0.6,s+3*bl+0.02)
        for k in range(8): put(buf,hat()*0.6,s+k*bl/2+(0.045 if k%2 else 0))
        put(buf,bass(mf(CH[c][0]-12),bl*1.8)*0.9,s)
    crack=(rng.random(len(buf))>0.9993)*rng.standard_normal(len(buf))*0.08
    return buf+lp(crack,5000,1)
def epic():
    bpm=90; bl=beat_len(bpm); bars=12; D=bars*4*bl; buf=np.zeros(int(D*SR))
    prog=['Dm','Bb','F','C']
    for b in range(bars):
        c=prog[b%4]; s=b*4*bl
        put(buf,pad([mf(n-12) for n in CH[c]]+[mf(CH[c][0]-24)],4*bl,a=1.0,r=1.0,bright=900)*(0.5+0.5*b/bars),s)
        put(buf,pad([mf(n+12) for n in CH[c]],4*bl,a=1.5,r=1.0,bright=2500)*0.35,s)
        put(buf,tom(70)*1.0,s); put(buf,tom(90)*0.8,s+2*bl)
        if b%4==3:
            for k in range(4): put(buf,tom(110-k*8)*0.7,s+3*bl+k*bl/4)
    return buf
def happy():
    bpm=132; bl=beat_len(bpm); bars=16; D=bars*4*bl; buf=np.zeros(int(D*SR))
    pent=[60,62,64,67,69,72,74,76]; prog=['C','Am','F','G']
    mel=[0,2,4,2,5,4,2,1, 0,2,4,5,7,5,4,2]
    for b in range(bars):
        c=prog[b%4]; s=b*4*bl; root=CH[c][0]
        for k in range(4): put(buf,kick()*0.7,s+k*bl)
        for k in (1,3): put(buf,clap()*0.9,s+k*bl)
        for k in range(8): put(buf,hat()*0.7,s+k*bl/2+(0.0))
        for k in range(8): put(buf,bass(mf(root-12+(7 if k%4==2 else 0)),bl/2*0.8),s+k*bl/2)
        for k in range(8):
            n=pent[mel[(b*8+k)%16]]; put(buf,pluck(mf(n),0.5,7)*0.7,s+k*bl/2)
    return buf
def mystery():
    bpm=60; bl=beat_len(bpm); bars=8; D=bars*4*bl; buf=np.zeros(int(D*SR))
    put(buf,pad([mf(38),mf(45)],D,a=3,r=3,bright=500)*1.1,0)
    scale=[62,65,67,69,72,74,77]
    for k in range(14): put(buf,bell(mf(scale[int(rng.integers(0,7))]+int(rng.choice([0,12]))),3.5)*0.6,float(rng.random())*(D-3.5))
    put(buf,pad([mf(50),mf(53),mf(57)],12,a=4,r=4,bright=700)*0.4,4)
    return buf
os.makedirs('/tmp/gen/music',exist_ok=True)
for name,fn,rv in (('calm',calm,(1.8,0.3)),('upbeat',upbeat,(0.8,0.15)),('lofi',lofi,(1.2,0.25)),('epic',epic,(2.8,0.35)),('happy',happy,(0.6,0.12)),('mystery',mystery,(3.5,0.45))):
    m=fn(); m=reverb(m,*rv); st=norm(stereo(m)); save('music/'+name,st,96)
print(os.popen('ls -l /tmp/gen/music').read())

# --- звуки ---
os.makedirs('/tmp/gen/sfx',exist_ok=True)
def sweep(d,f0,f1,q=0.35,gain=1.0,attack=0.35):
    n=int(d*SR); x=rng.standard_normal(n); out=np.zeros(n); blk=512
    for i in range(0,n,blk):
        fr=i/n; f=f0*(f1/f0)**fr; seg=x[i:i+blk]
        b,a=butter(2,[max(60,f*(1-q))/(SR/2),min(0.95,f*(1+q)/(SR/2)*1)],'band'); out[i:i+blk]=lfilter(b,a,seg)
    tt=np.linspace(0,1,n); e=np.where(tt<attack,(tt/attack)**1.5,((1-tt)/(1-attack))**1.8)
    return out*e*gain
def fin(x,peak=0.7):
    x=x/np.max(np.abs(x))*peak; return np.stack([x,x],1)
whoosh=sweep(0.7,300,3500,0.5,attack=0.4)
swish=sweep(0.35,2500,800,0.45,attack=0.2)
tt=t(0.5)
shutter=np.zeros(int(0.5*SR)); 
for off,a in ((0,1.0),(0.07,0.7)):
    c=hp(rng.standard_normal(int(0.03*SR)),1800)*np.exp(-t(0.03)*140); put(shutter,c*a,off)
    put(shutter,np.sin(2*np.pi*900*t(0.02))*np.exp(-t(0.02)*200)*0.5*a,off)
pop=np.sin(2*np.pi*np.cumsum(180+700*np.exp(-t(0.15)*30))/SR)*np.exp(-t(0.15)*28)
ding=bell(1319,1.2)*1.0
for name,x in (('whoosh',whoosh),('swish',swish),('shutter',shutter),('pop',pop),('ding',ding)):
    save('sfx/'+name,fin(x),64)
print(os.popen('ls -l /tmp/gen/sfx').read())
