// Nagi 0.3.2 - mono time-domain pitch synchronous overlap-add
#include <stdio.h>
#include <stdlib.h>
#include <stdint.h>
#include <string.h>
#include <math.h>
#define R 44100
#define PI 3.141592653589793
static void fail(const char*s){fprintf(stderr,"Nagi: %s\n",s);exit(1);}
static double clip(double x,double a,double b){return fmin(b,fmax(a,x));}
static void *alloc(size_t n,size_t s){void*p=calloc(n,s);if(!p)fail("memory");return p;}
static unsigned readle(FILE*f,int n){
 unsigned v=0;for(int i=0;i<n;i++){int b=getc(f);if(b<0)fail("short WAV");v|=(unsigned)b<<(8*i);}return v;
}
static void put(FILE*f,unsigned v,int n){while(n--){putc(v&255,f);v>>=8;}}
static int N;
static float *x;
static float interp(float*a,int n,double t){
 t=clip(t,0,n-1);int i=t;return i+1<n?a[i]+(t-i)*(a[i+1]-a[i]):a[i];
}
static void load(char*path,double offset,double cut){
 FILE*f=fopen(path,"rb");if(!f)fail("input");
 if(readle(f,4)!=0x46464952)fail("RIFF");
 readle(f,4);if(readle(f,4)!=0x45564157)fail("WAVE");
 int ch=0,sr=0,b=0,fmt=0;unsigned size;
 for(;;){
 unsigned id=readle(f,4);size=readle(f,4);long pos=ftell(f);
 if(id==0x61746164)break;
 if(id==0x20746d66&&size>=16){
 fmt=readle(f,2);ch=readle(f,2);sr=readle(f,4);readle(f,4);readle(f,2);b=readle(f,2);
 if(fmt==65534&&size>=40){fseek(f,pos+24,SEEK_SET);fmt=readle(f,2);}
 }
 if(fseek(f,pos+size+(size&1),SEEK_SET))fail("chunk");
 }
 if(ch<1||ch>8||sr<8000||sr>192000||!((fmt==1&&(b==8||b==16||b==24||b==32))||(fmt==3&&b==32)))fail("format");
 int stride=ch*b/8;long frames=size/stride;
 long start=clip(round(offset*sr/1000),0,frames);
 long end=clip(round(cut<0?start-cut*sr/1000:frames-cut*sr/1000),0,frames);
 int n=end-start;if(n<2||n>sr*90)fail("oto range");
 fseek(f,start*stride,SEEK_CUR);float*a=alloc(n,sizeof(float));
 for(int i=0;i<n;i++)for(int j=0;j<ch;j++){
 uint32_t u=readle(f,b/8);float v;
 if(fmt==3)memcpy(&v,&u,4);else v=b==8?((int)u-128)/128.:((int32_t)(u<<(32-b)))/2147483648.;
 a[i]+=clip(v,-1,1)/ch;
 }
 fclose(f);N=fmax(1,round(n*(double)R/sr));x=alloc(N,sizeof(float));
 for(int i=0;i<N;i++)x[i]=interp(a,n,i*(double)sr/R);
 free(a);
}
static void save(char*path,float*y,int n){
 FILE*f=fopen(path,"wb");if(!f)fail("output");
 fputs("RIFF",f);put(f,36+2*n,4);fputs("WAVEfmt ",f);put(f,16,4);put(f,1,2);put(f,1,2);
 put(f,R,4);put(f,R*2,4);put(f,2,2);put(f,16,2);fputs("data",f);put(f,2*n,4);
 for(int i=0;i<n;i++)put(f,lrint(32767*clip(y[i],-1,1)),2);
 int err=ferror(f);if(fclose(f)||err)fail("write");
}
static double corr(int c,int lag,int span,int step){
 double a=0,b=0,d=0;
 int lo=fmax(0,c-span/2),hi=fmin(N-lag,c+span/2);
 if(hi-lo<span/3)return 0;
 for(int i=lo;i<hi;i+=step){double u=x[i],v=x[i+lag];a+=u*u;b+=v*v;d+=u*v;}
 return d/sqrt(a*b+1e-15);
}
#define H 220
static float *period,*voice;
static int nf;
static double at(float*a,double t){return interp(a,nf,t/H);}
static void analyse(void){
 nf=N/H+2;period=alloc(nf,sizeof(float));voice=alloc(nf,sizeof(float));
 double prev=0;
 for(int j=0;j<nf;j++){
 int c=j*H,k=200;double best=-2,conf=0;
 for(int l=48;l<=736;l+=4){
 double r=corr(c-l/2,l,1000,5);
 double score=r-.00015*l-(prev?.06*fmin(1,fabs(log(l/prev))):0);
 if(score>best){k=l;best=score;}
 }
 int p=k;for(int l=k-4;l<=k+4;l++){
 double r=corr(c-l/2,l,1000,2);if(r>conf){conf=r;p=l;}
 }
 period[j]=p;voice[j]=clip((conf-.39)/.37,0,1);
 prev=conf>.6?p:0;
 }
 for(int j=1;j<nf-1;j++){
 double a=period[j-1],b=period[j+1];
 if(fabs(a-b)<.1*a)period[j]=clip(period[j],fmin(a,b),fmax(a,b));
 voice[j]=(voice[j-1]+2*voice[j]+voice[j+1])/4;
 }
}
static int digit(char c){
 const char*s="ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
 const char*p=strchr(s,c);return p&&c?p-s:-1;
}
static double num(char*s){double v=strtod(s,NULL);return isfinite(v)?clip(v,-1e7,1e7):0;}
static double note(char*s){
 const char*names="C D EF G A B";const char*p=strchr(names,*s);
 if(!*s||!p)fail("note");
 int h=p-names;s++;if(*s=='#'){h++;s++;}else if(*s=='b'){h--;s++;}
 return 440*exp2((h+12*(clip(num(s),-2,10)+1)-69)/12.);
}
static double fixed,attack,duration;
static double source(double t){
 if(t<attack)return clip(t*fixed/fmax(1,attack),0,N-1);
 return clip(fixed+(t-attack)*(N-fixed)/fmax(1,duration-attack),0,N-1);
}
static double flag(char*s,char key){
 double value=0;
 while(*s){
 char c=*s++;char*end;
 if((*s>='0'&&*s<='9')||*s=='-'||*s=='+'){
 long k=strtol(s,&end,10);
 if(end!=s&&c==key)value=k;
 s=end;
 }
 }
 return value;
}
int main(int argc,char**v){
 if(argc<10)fail("in.wav out.wav C4 velocity flags offset length consonant cutoff [volume modulation !tempo pitch]");
 load(v[1],num(v[6]),num(v[9]));
 int n=round(clip(num(v[7]),0,90000)*44.1);if(!n)n=N;
 duration=n;fixed=clip(num(v[8])*44.1,0,N-1);attack=fixed*exp2(1-clip(num(v[4]),0,200)/100);
 double gain=argc>10?clip(num(v[10]),0,200)/100:1,mod=argc>11?clip(num(v[11]),0,100)/100:0;
 double bpm=argc>12?num(v[12]+(v[12][0]=='!')):120;if(bpm<=0)bpm=120;
 double tick=R*60./(96*clip(bpm,1,2000)),base=note(v[3]);
 int cap=n/tick+4,count=0;float*bend=alloc(cap,sizeof(float));
 char*s=argc>13?v[13]:"";
 while(*s&&count<cap){
 if(*s=='#'&&count){char*end;long rep=strtol(s+1,&end,10);if(*end!='#')break;
 while(rep-->0&&count<cap){bend[count]=bend[count-1];count++;}s=end+1;}
 else {int a=digit(*s++),b=digit(*s);if(a<0||b<0)break;s++;int z=a*64+b;bend[count++]=z>=2048?z-4096:z;}
 }
 if(!count)count=1;
 char*f=v[5];
 double scale=exp2(-clip(flag(f,'g'),-100,100)/400);
 double tone=clip(flag(f,'T'),-100,100)/160;
 double air=clip(flag(f,'B'),0,100)/100;
 double consonant=exp2(clip(flag(f,'C'),-100,100)/100);
 double tension=clip(flag(f,'K'),0,100)/100;
 double onset=clip(flag(f,'A'),0,100)*44.1;
 double tail=clip(flag(f,'F'),0,100)*44.1;
 base*=exp2(clip(flag(f,'t'),-1200,1200)/1200);
 analyse();
 // Source epochs: refine the predicted next period by waveform alignment.
 double*marks=alloc(N/24+8,sizeof(double));int m=0;
 double sum=0,w=0;
 for(double t=0;t<N;){
 marks[m++]=t;double p=at(period,t),q=at(voice,t);int k=round(p);
 if(q>.4){
 double best=-3;int range=p*.14;
 for(int l=k-range;l<=k+range;l++){
 double score=corr(t,l,2*k,3)-2*pow((l-p)/p,2);
 if(score>best){best=score;marks[m]=l;}
 }
 k=marks[m];sum+=q*log(k);w+=q;
 }
 t+=k;
 }
 double ref=w?exp(sum/w):200;
 float*y=alloc(n,sizeof(float)),*weight=alloc(n,sizeof(float));
 int upward=0;
 float*dry=scale<1?alloc(n,sizeof(float)):NULL;
 int j=0;
 for(double t=0;t<n;){
 double u=source(t);while(j+1<m&&u>(marks[j]+marks[j+1])*.5)j++;
 double p=at(period,u),cents=interp(bend,count,t/tick);
 double hop=clip(R/base*exp2(-cents/1200)*pow(clip(p/ref,.85,1.18),mod),20,1100);
 if(hop<p*.97 && at(voice,u)>.6)upward=1;
 double radius=clip(p,hop*1.03,hop*1.45);
 for(int i=fmax(0,ceil(t-radius));i<n&&i<t+radius;i++){
 double d=i-t,h=.5+.5*cos(PI*d/radius);
 y[i]+=h*interp(x,N,marks[j]+d*scale);weight[i]+=h;
 if(dry)dry[i]+=h*interp(x,N,marks[j]+d);
 }
 t+=hop;
 }
 // Retain unshifted upper harmonics. Zero-phase lowpass on the GEN difference.
 if(dry){
 for(int i=0;i<n;i++){double w=fmax(weight[i],.001);
 float delta=(y[i]-dry[i])/w;y[i]=dry[i]/w;dry[i]=delta;weight[i]=1;}
 double k=tan(PI*2300/R),a=1/(1+sqrt(2)*k+k*k),b=k*k*a;
 double c=2*(k*k-1)*a,e=(1-sqrt(2)*k+k*k)*a;
 for(int pass=0;pass<2;pass++){
 double s1=0,s2=0;
 for(int j=0;j<n;j++){
 int i=pass?n-1-j:j;double u=dry[i],v=b*u+s1;
 s1=2*b*u-c*v+s2;s2=b*u-e*v;dry[i]=v;
 }}
 for(int i=0;i<n;i++)y[i]+=dry[i];
 free(dry);
 }
 // Fixed-rate overlapping grains preserve noise without imposing the note period.
 float*noise=alloc(n,sizeof(float));
 for(int t=0;t<n+H;t+=H){
 double u=source(t);
 for(int i=t>H?t-H:0;i<n&&i<t+H;i++){
 int d=i-t;noise[i]+=(.5+.5*cos(PI*d/H))*interp(x,N,u+d);
 }}
 // Compare 60 ms local AC energy before timbre controls. Only recover
 // lost voiced energy on upward shifts. Never normalize note volume.
 int step=882, blocks=n/step+2;
 float*lift=alloc(blocks,sizeof(float));
 if(upward){
 for(int b=0;b<blocks;b++){
 int mid=b*step;
 double u=source(mid),p=at(period,u);
 double ratio=p*base/R*exp2(interp(bend,count,mid/tick)/1200)/pow(clip(p/ref,.85,1.18),mod);
 double mix=clip((ratio-1.03)/.2,0,1)*clip((at(voice,u)-.5)*2,0,1);
 if(mix<=0)continue;
 double sx=0,sy=0,xx=0,yy=0;
 int len=fmin(2646,fmin(n,N));
 int a=clip(u-len/2,0,N-len),o=clip(mid-len/2,0,n-len);
 for(int k=0;k<len;k+=2){
 double r=x[a+k],v0=y[o+k]/fmax(weight[o+k],.001);
 sx+=r;sy+=v0;xx+=r*r;yy+=v0*v0;
 }
 int cnt=(len+1)/2;
 xx=xx/cnt-pow(sx/cnt,2);yy=yy/cnt-pow(sy/cnt,2);
 if(yy>1e-7 && xx>yy)lift[b]=mix*.9*(fmin(3.16,sqrt(xx/yy))-1);
 }
 for(int b=1;b<blocks-1;b++)lift[b]=.25*lift[b-1]+.5*lift[b]+.25*lift[b+1];
 }

 double low=0,dc=0;
 for(int i=0;i<n;i++){
 double q=at(voice,source(i)),z=q*y[i]/fmax(weight[i],.001)+(1-q)*noise[i]*consonant;
 dc+=.006*(z-dc);z-=dc;low+=.24*(z-low);z+=tone*(z-low);
 if(tension>0)z+=q*tension*(tanh(2.4*z)-z)*.65;
 double v0=gain*z;
 if(upward){
 double boost=q*q*interp(lift,blocks,(double)i/step);
 double room=fmax(0,.99/fmax(.00001,fabs(v0))-1);
 if(boost>0 && room>0)v0*=1+boost/pow(1+pow(boost/room,4),.25);
 }
 y[i]=v0*fmin(1,fmin(i/(44+onset),(n-1-i)/(44+tail)));
 }
 // Subtract only the pitch-coherent component, preserving irregular detail.
 // Reuse scratch buffers; no random excitation. Track pitch at 1 ms intervals.
 if(air>0){
 double hop=0,dh=0;
 for(int i=0;i<n;i++){
 if(i%44==0){
 double h[2];
 for(int k=0;k<2;k++){
 double t=i+k*44,p=at(period,source(t));
 h[k]=clip(R/base*exp2(-interp(bend,count,t/tick)/1200)*pow(clip(p/ref,.85,1.18),mod),20,1100);
 }
 hop=h[0];dh=(h[1]-hop)/44;
 }
 double q=at(voice,source(i));
 double guard=clip((fmin(i,n-1-i)-hop)/hop,0,1);
 double core=.5*y[i]+.25*(interp(y,n,i-hop)+interp(y,n,i+hop));
 noise[i]=core;weight[i]=q*q*guard;
 hop+=dh;
 }
 // Smooth the edges of the subtraction band without phase delay.
 for(int pass=0;pass<2;pass++){
 double lp=0;
 for(int j=0;j<n;j++){
 int i=pass?n-1-j:j;
 lp+=.49*(noise[i]-lp);noise[i]=lp;
 }}
 for(int i=0;i<n;i++){
 double d=.67*air*weight[i]*noise[i];
 y[i]-=d;
 }
 }
 save(v[2],y,n);return 0;
}