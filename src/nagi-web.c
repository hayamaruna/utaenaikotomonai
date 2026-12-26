#define NULL ((void*)0)
extern double fmin(double,double),fmax(double,double),sqrt(double),fabs(double),log(double),exp(double),exp2(double),pow(double,double),round(double),ceil(double),cos(double),tan(double),tanh(double);
#define R 44100
#define PI 3.141592653589793
static double clip(double x,double a,double b){return fmin(b,fmax(a,x));}
extern unsigned char __heap_base; static unsigned cursor;
static void *alloc(unsigned n,unsigned s){unsigned start=(cursor+7)&~7u; unsigned end=start+n*s; unsigned pages=__builtin_wasm_memory_size(0); if(end>pages*65536u && __builtin_wasm_memory_grow(0,(end-pages*65536u+65535)/65536)==(unsigned)-1)__builtin_trap(); cursor=end; unsigned char *p=(void*)start; for(unsigned i=0;i<n*s;i++)p[i]=0; return p;}
#define free(x) ((void)0)
static int N;
static float *x;
static float interp(float*a,int n,double t){
 t=clip(t,0,n-1);int i=t;return i+1<n?a[i]+(t-i)*(a[i+1]-a[i]):a[i];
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
static double fixed,attack,duration;
static double source(double t){
 if(t<attack)return clip(t*fixed/fmax(1,attack),0,N-1);
 return clip(fixed+(t-attack)*(N-fixed)/fmax(1,duration-attack),0,N-1);
}
__attribute__((export_name("input"))) unsigned input(int len){cursor=(unsigned)&__heap_base; N=len; x=alloc(len,4);return (unsigned)x;}
static float *curve; static int curve_n;
__attribute__((export_name("curves"))) unsigned curves(int n){curve_n=n;curve=alloc(n*3,4);return (unsigned)curve;}
__attribute__((export_name("render"))) unsigned render(int n,double fixedms,double midi,double g,double T,double B,double C,double K,double A,double F,double t,double velocity,double gain,double mod){
 duration=n;fixed=clip(fixedms*44.1,0,N-1);attack=fixed*exp2(1-clip(velocity,0,200)/100);double base=440*exp2((midi-69+t/100)/12);int count=curve_n;double tick=(double)(n-1)/fmax(1,count-1);float*bend=curve;
 double scale=exp2(-clip(g,-100,100)/400),tone=clip(T,-100,100)/160,air=clip(B,0,100)/100,consonant=exp2(clip(C,-100,100)/100),tension=clip(K,0,100)/100,onset=clip(A,0,100)*44.1,tail=clip(F,0,100)*44.1;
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
 dc+=.006*(z-dc);z-=dc;low+=.24*(z-low);z+=(tone+interp(curve+2*count,count,i/tick)/160)*(z-low);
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
 {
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
 double d=.67*clip(air+interp(curve+count,count,i/tick)/100,0,1)*weight[i]*noise[i];
 y[i]-=d;
 }
 }
 return (unsigned)y;
}
