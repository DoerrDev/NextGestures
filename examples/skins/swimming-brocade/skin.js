// 游鳞 · positions on the spine are measured in pixels behind the nose.
let phase=0, previousTime=0, lastX, lastY, drive=0, angle=0, wake=[], spine=[]
function draw(f,canvas){
  const c=canvas.getContext('2d'), P=f.points
  c.clearRect(0,0,f.width,f.height)
  const {sin,cos,hypot,atan2,PI,min,max}=Math, tau=2*PI
  const miss=f.success===false, u=f.released?min(1,f.after/(miss?520:1120)):0
  if(!P.length || u>=1)return
  const head=P[P.length-1], dt=min(60,max(1,f.elapsed-previousTime))
  if(f.phase==='start'||lastX===undefined){
    angle=f.direction||0; lastX=head.x; lastY=head.y; wake=[]; spine=[]; phase=drive=0
  }
  previousTime=f.elapsed
  const travel=hypot(head.x-lastX,head.y-lastY)
  drive+=(min(1,travel*2/dt)-drive)*(1-Math.exp(-dt/85))
  phase+=dt*(.0045+.012*drive)
  lastX=head.x; lastY=head.y
  let i=P.length-1
  while(i>0 && hypot(head.x-P[i].x,head.y-P[i].y)<14)i--
  if(travel && head!==P[i]){
    const turn=atan2(head.y-P[i].y,head.x-P[i].x)-angle
    angle+=atan2(sin(turn),cos(turn))*min(1,dt/42+.15)
  }
  const rise=min(1,.28+f.elapsed/145), scale=rise*(1-.74*u*u)
  const glide=(miss?5:46)*(1-(1-u)**3)
  const x=head.x+glide*cos(angle+.48*u), y=head.y+glide*sin(angle+.48*u)
  const ink='#103a41', pearl='#fff9df', red=miss?'#789494':'#ee451e', gold='#ffaf38'
  const disc=(a,b,r,col)=>{c.fillStyle=col;c.beginPath();c.arc(a,b,r,0,tau);c.fill()}
  const line=(p,col,w)=>{c.strokeStyle=col;c.lineWidth=w;c.stroke(p)}
  function ring(a,b,r,alpha){
    c.globalAlpha=alpha
    const p=new Path2D()
    p.ellipse(a,b,r,r*.56,-.14,0,tau)
    line(p,'#13506099',2.3);line(p,'#bbfff2',1)
  }
  c.save()
  c.lineJoin=c.lineCap='round'
  // A continuous centreline keeps sharp turns legible under the moving wake.
  const path=new Path2D()
  for(const p of P)path.lineTo(p.x,p.y)
  c.globalAlpha=.76*(1-u)**3
  line(path,'#103d4e',4.6);line(path,'#35c6bd',3);line(path,'#deffeb',1.05)
  if(travel>0 && (!wake.length||hypot(x-wake.at(-1).x,y-wake.at(-1).y)>7)){
    wake.push({x,y,t:f.elapsed,a:angle})
  }
  wake=wake.filter(p=>f.elapsed-p.t<780)
  for(const s of [-1,1]){
    let prev
    for(const w of wake){
      const age=(f.elapsed-w.t)/780
      const wid=s*(3+age*(24+4*sin(w.t*.012)))
      const a=w.x-wid*sin(w.a),b=w.y+wid*cos(w.a)
      c.globalAlpha=(1-age)*(1-u)*.74
      if(prev && hypot(a-prev[0],b-prev[1])<56){
        const seg=new Path2D();seg.moveTo(...prev);seg.lineTo(a,b)
        line(seg,s===1?'#5adad1':'#d2ffea',1.6-age)
      }
      if(sin(w.t*1.86+s)>.37)disc(a,b,.7+age*1.3,s===1?gold:pearl)
      prev=[a,b]
    }
  }
  if(f.elapsed<510)ring(P[0].x,P[0].y,3+f.elapsed*.065,.7*(1-f.elapsed/510))
  if(u){
    ring(head.x,head.y,5+58*Math.sqrt(u),.85*(1-u))
    if(!miss&&u>.18)ring(head.x,head.y,3+46*Math.sqrt(u-.18),sin((u-.18)/.82*PI)*.68)
  }
  // Resample backwards, then limit joint curvature to survive a reversal.
  let j=P.length-1, ax=x,ay=y, heading=angle
  const joints=[{x,y,a:angle}]
  for(let k=1;k<=25;k++){
    const step=scale*4
    while(j>0&&hypot(P[j].x-ax,P[j].y-ay)<step*2.4)j--
    if(hypot(P[j].x-ax,P[j].y-ay)>step*1.5 && j>0){
      const delta=atan2(ay-P[j].y,ax-P[j].x)-heading
      heading+=max(-.19,min(.19,atan2(sin(delta),cos(delta))))
    }
    const prior=spine[k]
    if(prior){
      const da=heading-prior.a
      heading=prior.a+atan2(sin(da),cos(da))*min(1,dt/38)
    }
    ax-=step*cos(heading);ay-=step*sin(heading)
    const wave=scale*(1+drive)*10*(k/25)**2*sin(phase-k*.245)
    joints.push({x:ax-wave*sin(heading),y:ay+wave*cos(heading),a:heading})
  }
  spine=joints
  function at(k,r=0){
    const p=joints[k]
    return [p.x-r*scale*sin(p.a),p.y+r*scale*cos(p.a)]
  }
  function shape(nodes,fill,edge='#12454d99',w=.85){
    const p=new Path2D()
    for(const q of nodes)p.lineTo(...at(...q))
    p.closePath();c.fillStyle=fill;c.fill(p);if(edge)line(p,edge,w)
    return p
  }
  c.globalAlpha=rise*(1-u*u)
  for(const s of [-1,1]){
    const fl=s*(18+3*cos(phase))
    shape([[5,6*s],[6,13*s],[8,fl],[10,fl],[11,fl*.77],[9,7*s]],'#ffdf9be0')
    for(let n=0;n<3;n++){
      const p=new Path2D();p.moveTo(...at(6,s*7));p.lineTo(...at(8+n,fl*.9));line(p,'#d66932',.65)
    }
    shape([[15,0],[18,4*s],[21,11*s],[23,13*s],[25,13*s],[24,9*s],[23,4*s],[21,0]],'#fff4ccea')
    shape([[16,0],[20,5*s],[22,10*s],[24,11*s],[22,5*s],[19,0]],red,null)
  }
  const widths=[2,6,8,9,10,10,9.8,9,8.5,7.7,6.5,5.6,4.6,3.6,3,2.6,2.5,1.9]
  const body=widths.map((r,k)=>[k,r])
  const fish=shape([...body,...body.map(([k,r])=>[k,-r]).reverse()],pearl,ink,1.25)
  c.save();c.clip(fish)
  shape([[1,-1],[2,-5],[4,-6],[5,-2],[4,4],[2,5]],red,null)
  shape([[5,-12],[9,-10],[8,-4],[10,1],[9,6],[7,11],[6,3],[7,-1]],red,null)
  shape([[10,-6],[13,-6],[15,2],[13,7],[12,2]],red,null)
  shape([[9,3],[10,2],[12,6],[11,9],[9,7]],ink,null)
  shape([[14,-6],[17,-3],[16,1],[15,1]],ink,null)
  for(let k=6;k<15;k++)for(let m=-1;m<=1;m++){
    const [a,b]=at(k,3.5*m+(k%2)*1.5)
    c.beginPath();c.arc(a,b,2.4*scale,joints[k].a+2,joints[k].a+4.3)
    c.strokeStyle='#ffc869bd';c.lineWidth=.75;c.stroke()
  }
  c.restore()
  for(const s of [-1,1]){
    const [a,b]=at(2,s*6.6)
    disc(a,b,1.9*scale,ink);disc(a+.45,b-.4,.66*scale,'white')
  }
  c.restore()
}
