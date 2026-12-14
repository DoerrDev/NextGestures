let route, last
function draw(f, canvas) {
  const c=canvas.getContext('2d'), pts=f.points
  c.clearRect(0,0,f.width,f.height)
  const u=f.released ? Math.min(1,f.after/680) : 0
  if (u>=1 || !pts.length) return
  if (!route || f.phase!=='frame' || last!==pts[pts.length-1].t || pts.length===1024) {
    route=new Path2D()
    for (const p of pts) route.lineTo(p.x,p.y)
    last=pts[pts.length-1].t
  }
  c.save()
  c.lineCap=c.lineJoin='round'
  const miss=f.success===false
  function trace(width,color,alpha,offset=0){
    c.save()
    c.translate(0,offset)
    c.lineWidth=width
    c.strokeStyle=color
    c.globalAlpha=alpha*(1-u)
    c.stroke(route)
    c.restore()
  }
  const slip=u*u*13
  trace(8,'#342019',.45)
  trace(5,miss?'#785947':'#a54824',1)
  trace(2.2,'#14716d',1,3+slip)
  trace(1.3,'#f6ce83',1,-2-slip*.4)
  trace(.9,'#ffeccc',1,1+slip*.5)
  c.globalAlpha=1-u
  for(let i=0;i<pts.length;i+=Math.max(1,Math.ceil(pts.length/92))){
    const p=pts[i],d=Math.sin(i*89.2)
    c.fillStyle=d>0?'#b7542b':'#1e706a'
    c.fillRect(p.x+d*slip,p.y+4+d*4+u*u*(28+21*d),2.4+d,1.6)
  }
  c.restore()
}
