let route, last
function draw(f, canvas) {
  const c=canvas.getContext('2d'), pts=f.points
  c.clearRect(0,0,f.width,f.height)
  const u=f.released ? Math.min(1,f.after/760) : 0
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
  trace(9,'#061934',.44)
  trace(5,miss?'#69728b':'#198cda',.93)
  trace(1.6,'#c2faff',1)
  const index=Math.floor((pts.length-1)*(1-u*u))
  const p=pts[index]
  c.translate(p.x,p.y)
  c.globalAlpha=1-u
  const star=c.createRadialGradient(0,0,0,0,0,19)
  star.addColorStop(0,'white')
  star.addColorStop(.15,'#fff3bd')
  star.addColorStop(.31,miss?'#ff6853':'#fdae56')
  star.addColorStop(1,'#ffb05300')
  c.fillStyle=star
  c.fillRect(-19,-19,38,38)
  c.fillStyle='#fff3cd'
  c.fillRect(-21,-.6,42,1.2)
  c.fillRect(-.6,-9,1.2,18)
  c.restore()
}
