"""The approach to Ashwick Manor. Render a frame range for the silent opening film."""
import os
from pathlib import Path
import sys
sys.path.insert(0, str(Path(__file__).resolve().parent))
from studio import *
import grounds
from grounds import patina, Geometry

scene.render.resolution_x = int(os.getenv('ASHWICK_WIDTH', '1280'))
scene.render.resolution_y = scene.render.resolution_x * 9 // 16
scene.render.fps = 24
scene.frame_end = 96
scene.world.color = (.018,.042,.092)
scene.cycles.max_bounces = 3
scene.cycles.diffuse_bounces = 1
scene.cycles.glossy_bounces = 1
scene.view_settings.exposure = .28
slate = patina(finish('24394f', .38, .31, grain=7),14,.26)
stone = patina(finish('8493a1', .12, .54, grain=6),14,.31)
carve = patina(finish('c6bea4', .13, .4, grain=4),16,.17)
dusk = patina(finish('394d5a', .11, .64, grain=5),11,.3)
bronze = patina(finish('bd7d39', .68, .25),8,.09)
cyan = finish('60eaff', glow=2.8)
dial_face = finish('ffdea1', glow=1.76)
copper = finish('99572f',.72,.3)
panes = [(finish(hue,.11,.25,glow=lux),hue,lux) for hue,lux in
         [('ffc066',2.9),('ffd28e',3.2),('ff9e40',1.85),('ffb950',2.15)]]
shade = finish('14243e',.32,.13)
drapes = Geometry('Velvet swags',[finish('843222', .12, .6),finish('9c4534', .08, .64)])
blocks = Geometry('Quarried limestone',[patina(finish(c,.08,.61),16,.32) for c in
                  ('53626c','69717b','566876','485962','675f55','75808b','849098')])
def ashlar(x,y,z,w,h):
    # Stagger the header stones at each course and keep the joints recessed.
    for i in range(int(h/13)):
        a = 0
        while a<w:
            span = min(w-a,rng.uniform(18,42))
            if w-a-span < 10:
                span=w-a
            blocks.block(x-w/2+a+span/2,y+.65,z+6.5+i*13,span-.74,
                         rng.uniform(1.5,2.4),12.18,rng.randrange(5))
            a+=span

def arch(x,y,z,r,mat,ribs=13):
    # Splayed stone voussoirs and a slightly projecting keystone.
    for i in range(ribs):
        a = (i+.5)*pi/ribs
        b = 3.2 if i==ribs//2 else 0
        obj=box(x+r*cos(a),y+b,z+r*sin(a),r*pi/ribs-.48,10+b,7+b,
                carve if b else mat,.34)
        obj.rotation_euler.y=pi/2-a

def window(x,y,z,w,h,lit,arched=False):
    box(x,y,z,w+9,13,h+9,stone,1)
    glass = rng.choice(panes)[0] if lit else shade
    box(x,y+7,z,w,4,h,glass,.6)
    for k in (-.5,0,.5):
        box(x+k*w,y+10,z,2.1,4,h+3,iron,.3)
    for v in (-.5,-.13,.24,.5):
        box(x,y+10,z+h*v,w+4,4,2.1,iron,.3)
    # Dark mullions inside a carved reveal. Drapes break up the panes.
    for s in (-1,1):
        box(x+s*(w/2+3),y+7,z,3.6,11,h+6,carve,.5)
        if lit:
            for j in range(8):
                def pleat(i,f):
                    span = w*(.08+.46*(f-.35)**2)
                    return (x+s*(w*.5-span*i/8),y+9.38+(i%2)*.34,z+(f-.5)*h)
                for k in range(7):
                    a,b = k/7,(k+1)/7
                    drapes.faces([pleat(j,a),pleat(j+1,a),pleat(j+1,b),pleat(j,b)],
                                 [(0,1,2,3)],j%2)
    box(x,y+7,z-h/2-6,w+18,21,7,carve,.75)
    box(x,y+8,z-h/2-11,w+9,16,3,stone,.4)
    if arched:
        top=z+h/2
        cap=disc(x,y+5,top,w/2,5,glass,sides=24)
        cap.rotation_euler.x=pi/2
        arch(x,y+8,top,w/2+3,stone,11)
        for i in range(7):
            a=i*pi/6
            rod((x,y+10,top),(x+w*.5*cos(a),y+10,top+w*.5*sin(a)),1,iron)
    else:
        box(x,y+8,z+h/2+6,w+14,18,6,carve,.75)
    if lit:
        light(x,y+21,z,.75,'ff9740',32,(x,y+4,z-h*.68))

def spire(x,y,z,size):
    # A flared slate spire with weathered copper seams and a turned finial.
    def radius(t):
        return size*(.045+.955*(1-t)**1.45)
    for k in range(20):
        r=radius(k/20)
        disc(x,y,z+(k+.5)*size*.093,r+1,size*.093,slate,
             sides=12,ratio=radius((k+1)/20)/(r+1))
        if k%5==0:
            disc(x,y,z+k*size*.093,r+1.3,2,bronze,sides=12)
    for j in range(12):
        a=j*pi/6
        def corner(t):
            r=radius(t)+1
            return (x+r*cos(a),y+r*sin(a),z+size*1.86*t)
        for k in range(5):
            rod(corner(k/5),corner((k+1)/5),1.13,copper,6)
    rod((x,y,z+size*1.83),(x,y,z+size*2.29),1.95,gold)
    ball(x,y,z+size*1.97,8,bronze,(1,1,1.5))
    ball(x,y,z+size*2.12,4.5,gold)
    ball(x,y,z+size*2.29,2.4,glow)

def tower(x,y,w,h):
    box(x,y,h/2,w,195,h,dusk,3)
    ashlar(x,y+98,0,w,h)
    for z in (17,159,289,h-13,h):
        box(x,y,z,w+16,205,9,carve,1)
        box(x,y,z-6,w+11,201,4,stone,.7)
    for s in (-1,1):
        for i in range(int(h/18)):
            blocks.block(x+s*w*.436,y+100,9+18*i,14+i%2*7,12,17,5+i%2)
        for k in (-1,0,1):
            box(x+s*(w/2+1),y+k*67,h/2,10,10,h,stone,1)
    for z in (93,231,348):
        for dx in (-w*.16,w*.16):
            window(x+dx,y+101,z,35,69 if z<330 else 60,rng.random()>.2,z>330)
    for i in range(9):
        box(x+w*(i-4)/9,y+106,h-23,7,13,15,stone,1)
    spire(x,y,h+5,w*.76)

def dormer(x,y,z):
    box(x,y-28,z,51,67,62,dusk,.5)
    for s in (-1,1):
        box(x+s*16,y-21,z+46,51,83,6,slate,.75).rotation_euler.y=s*.74
        rod((x,y+19,z+61),(x+s*35,y+19,z+27),2.4,carve)
    ball(x,y+18,z+62,3,gold)
    window(x,y+5,z,30,40,rng.random()>.42)

def gallery(s):
    # Long side wings stand proud of the main façade, looking into the court.
    x=s*829
    box(x,-58,126,482,385,252,dusk,2)
    ashlar(x,135,0,482,252)
    for z in (12,123,248,259):
        box(x,-58,z,498,408,10,carve,.65)
    for i in range(6):
        u=s*(637+i*70)
        for k in (64,187):
            window(u,136,k,36,62,rng.random()>.25,True)
        box(u+s*35,140,125,9,13,236,stone,.7)
        if i%2:
            dormer(u,128,286)
    for side in (-1,1):
        box(x,-58+side*99,325,495,248,15,slate,1).rotation_euler.x=side*.61
    tower(s*1103,115,172,378)
    light(s*736,402,21,105,'72a4e5',121,(s*793,120,208))
    light(s*1120,415,128,160,'6a99d2',201,(s*1080,175,286))

def lantern(x,y,z,r=20):
    disc(x,y,z,r*.86,8,brass,1,8)
    disc(x,y,z+r,r*.7,r*1.74,glow,sides=8,ratio=1.17)
    disc(x,y,z+r*2,r,8,brass,2,8)
    disc(x,y,z+r*2.63,r,r,iron,sides=8,ratio=.18)
    for k in range(6):
        a=k*pi/3
        rod((x+.7*r*cos(a),y+.7*r*sin(a),z),(x+.85*r*cos(a),y+.85*r*sin(a),z+2*r),1.6,iron)
    ball(x,y,z+3.3*r,3,gold)
    light(x,y+3,z+r*1.2,r*.54,'ffad4e',r)

# A full-depth set, with the outer follies and the clock in one shot.
box(0,-64,181,1310,233,362,dusk,3)
ashlar(0,53,0,1310,362)
for z in (18,155,277,364):
    box(0,-64,z,1330,250,14,carve,2)
    box(0,-64,z-11,1321,244,5,stone,.5)
for side in (-1,1):
    roof = box(0,-64+side*75,443,1335,242,17,slate,2)
    roof.rotation_euler.x = side*.74
    for i in range(4):
        x=side*(224+79*i)
        for k,z in enumerate((90,214,322)):
            window(x,56,z,38,68 if k!=2 else 49,rng.random()>.31,k==1)
        box(x+side*34,57,188,11,16,359,stone,1)
        if i:
            dormer(x,79,415)
    for i in range(3):
        x=side*(250+i*115)
        box(x,-58,511,30,43,107,stone,2)
        box(x,-58,560,39,52,12,slate,1)
        for j in (-1,1):
            disc(x,-58+j*11,578,8,26,copper,sides=8)
            disc(x,-58+j*11,591,10,5,bronze,sides=8)
    tower(side*557,105,169,425)
    tower(side*184,114,140,434)
    gallery(side)
    for x in (304,434,612):
        light(side*x,335,29,80,'639fff',64,(side*x,42,330))
box(0,52,234,266,250,468,dusk,2)
ashlar(0,177,0,266,460)
for z in (28,154,282,455):
    box(0,52,z,284,257,14,stone,2)
spire(0,48,463,177)
for s in (-1,1):
    for x in (96,109):
        disc(s*x,191,375,5,164,carve,.7,12)
        for z in (298,310,439,451):
            disc(s*x,191,z,7,6,bronze,.5,12)
    for z in (313,437):
        box(s*72,181,z,26,8,26,slate,.8).rotation_euler.y=pi/4
        for r,depth,m in [(12,187,bronze),(10,189,iron),(6,191,gold)]:
            disc(s*72,depth,z,r,4,m,.32,8).rotation_euler.x=pi/2
        ball(s*72,194,z,3,cyan)
for i in range(18):
    box((i-8.5)*12,186,288,7,9,9,stone,.5)
for side in (-1,1):
    for k in range(2):
        window(side*(33+k*53),178,234,36,74,True)
    if __name__ != '__main__':
        continue  # descent.py installs the hinged doorway on this wall.
    box(side*30.3,222,102,60.3,7,143,mahogany,.6)
    for z in (60,105,148):
        for depth,w,h,m in ((226,51,38,brass),(227,48,36,walnut),(228,43,31,gold),(229,41,28,'63231a')):
            box(side*30.3,depth,z,w,1.5,h,m,.4)
    for r in (27,31):
        def arc(a):
            return (side*(1+r*sin(a)),231,105+r*cos(a))
        for i in range(16):
            rod(arc(i*pi/16),arc((i+1)*pi/16),.95,gold)
    for r,m,d in [(9,gold,232),(5,cyan,234)]:
        disc(side*11,d,105,r,2,m,.3,12).rotation_euler.x=pi/2
    box(side*173,222,100,224,11,190,stone,.6)
    for p in (67,92):
        for r,z,h,m in ((7,97,135,carve),(10,40,13,brass),(10,163,13,gold)):
            disc(side*p,232,z,r,h,m,.7,12)
    disc(side*79,242,103,7,21,glow,sides=8)
    light(side*79,250,103,9,'ffb45d',16)
    light(side*32,277,125,6,'ffc588',51,(side*31,222,104))
if __name__=='__main__':
    box(0,223,194,195,18,42,stone,1.6)
    box(0,236,174,201,13,5,gold,.9)
box(0,209,200,303,75,12,stone,1.4)
box(0,209,207,311,79,4,gold,1)
# Recessed entrance wing. These bays flank both the distance double and
# the fully articulated oak doors of the next camera segment.
leaves = patina(finish('235240',grain=5),14,.35)
for side in (-1,1):
    center = side*209
    ashlar(center,228.5,9,148,178)
    for z,w,h,m in ((19,154,15,stone),(33,152,7,carve),(179,154,6,carve),(190,161,12,stone)):
        box(center,234,z,w,19,h,m,.7)
    for p in (140,270):
        for z,h,r,m in ((37,14,13,carve),(107,129,9,stone),(164,7,10,bronze),(172,12,14,carve)):
            disc(side*p,243,z,r,h,m,.65,12)
    for p in (176,232):
        window(side*p,231,97,38,87,True,True)
    for i in range(8):
        box(side*(151+16*i),239,172,7,8,11,carve,.45)
    for y,z,r,m in ((278,35,23,stone),(278,43,18,bronze),(278,57,13,carve),(278,76,27,stone),(278,94,31,carve)):
        disc(side*194,y,z,r,10 if z!=76 else 31,m,.9,16,ratio=1 if z!=76 else 1.12)
    ball(side*194,278,113,28,leaves,(1,1,1.2))
    ball(side*194,278,148,20,leaves)
blocks.build()
drapes.build()
for s in (-1,1):
    for i in range(5):
        x = s*(9+i*17)
        box(x,233,186,11,3,11,brass,.3).rotation_euler.y=pi/4
        box(x,235,186,8,1,8,slate,.3).rotation_euler.y=pi/4
        ball(x,236,186,1.7,gold,sides=10)
for z in range(7):
    box(0,336-z*16,z*4+2,332-z*7,121,5,stone,.8)
box(0,234,26,278,156,9,stone,1)
for x in (-144,144):
    lantern(x,337,24)
light(0,282,114,12,'ffac52',38,(0,177,98))

# Clock dial on the front elevation.
for r,y,m in [(81,192,iron),(76,197,gold),(71,202,onyx),(66,207,dial_face),(37,210,brass),(36,211,dial_face),(17,214,iron),(16,215,gold)]:
    dial=disc(0,y,375,r,6,m,1,64)
    dial.rotation_euler.x=pi/2
for k in range(60):
    a=pi*k/30
    ball(73.6*sin(a),201,375+73.6*cos(a),.97 if k%5 else 1.62,bronze,sides=10)
    if k%5==0:
        for s in (-1,1):
            b=a+s*pi/12
            rod((31*sin(a),216,375+31*cos(a)),(16*sin(b),216,375+16*cos(b)),.35,copper,8)
        ball(31*sin(a),216,375+31*cos(a),1.3,bronze,sides=10)
        ball(12*sin(a),219,375+12*cos(a),.9,bronze,sides=10)
for k in range(60):
    a=pi*k/30
    tick=box(57*sin(a),212,375+57*cos(a),3.5 if not k%5 else 1.4,3,12 if not k%5 else 4,onyx)
    tick.rotation_euler.y=a
for i,value in enumerate(('XII','I','II','III','IV','V','VI','VII','VIII','IX','X','XI')):
    a=i*pi/6
    font=bpy.data.curves.new('Numeral',type='FONT')
    font.body=value
    font.align_x='CENTER'
    font.align_y='CENTER'
    font.size=.112
    font.extrude=.003
    font.materials.append(onyx)
    obj=place('Numeral',font,(44*sin(a),214,375+44*cos(a)))
    obj.rotation_euler.x=pi/2
    x,z=31*sin(a),375+31*cos(a)
    box(x,214,z,3,1.5,3,brass,.4).rotation_euler.y=pi/4
    rod((15*sin(a),215,375+15*cos(a)),(28*sin(a),215,375+28*cos(a)),.48,brass)
# The long minute hand pivots around the axle. The tip remains one piece
# with its engraved inlay in both segments of the clock shot.
hand=place('Minute hand',None,(0,220,375))
for z0,z1,r,m,depth in [(0,45,1.75,onyx,0),(10,42,.68,gold,1.44),(42,52,1.82,onyx,0)]:
    part=rod((0,depth,z0),(0,depth,z1),r,m,14)
    part.parent=hand
for r,d,m in ((3.35,0,onyx),(2.24,1,bronze),(1.32,2,onyx)):
    part=disc(0,d,44,r,2,m,.18,24)
    part.rotation_euler.x=pi/2
    part.parent=hand
rod((0,222,365),(0,222,407),3.5,onyx)
ball(0,224,375,6,brass)
ball(0,228,375,3.9,cyan)
light(0,405,446,17,'9bdbff',200,(0,183,368))

# A long avenue of wet slate recedes into the hills.
grounds.heavens()
grounds.woods()
grounds.gardens()
box(0,625,-11,3860,3660,18,patina(finish('1a3832',.02,.84,grain=7),26,.94))
drive = [patina(finish(m,.42,.15,grain=1.5),4,.18) for m in ['263f50','364151','294657','435260']]
for i in range(34):
    for j in range(9):
        side = j-4
        half = i%2 and abs(side)==4
        if not i%2 and side==4:
            continue
        x=(side+.5)*63 if not i%2 else side*63
        box(x-(side*3.94 if half else 0),289+i*49,-2,31 if half else 62,48,4,rng.choice(drive),.7)
for s in (-1,1):
    for j in range(12):
        y=405+j*136
        box(s*290,y,13,109,129,29,'173f36',8)
        if j%2==0 and j!=8:
            x=s*191
            disc(x,y,48,6,96,iron,1,10)
            disc(x,y,4,15,9,brass,1,10)
            disc(x,y,75,10,12,bronze,1,10)
            lantern(x,y,94,16)
    box(s*248,1060,2,12,1600,7,carve,1)
light(-510,293,1165,1540,'85cdff',450,(0,340,14))
light(672,158,841,420,'86b7f4',386,(0,200,115))
light(-610,1310,315,330,'5aa7df',280,(0,1110,66))
light(0,1222,435,250,'8bbbe1',500,(0,74,230))
flash=light(0,-430,1000,0,'b6dcff',800,(0,190,71))

# Wrought-iron double gates rotate on real hinges as the camera moves through.
gates=[]
for s in (-1,1):
    gx,gy=s*224,1112
    box(gx,gy,157,54,68,314,dusk,3)
    for z in (16,226,306):
        box(gx,gy,z,66,76,13,bronze,1.5)
    for u in (-1,1):
        for h in (40,210,295):
            box(gx+u*21,gy+36,h,3,4,20,bronze,.3)
    for k in range(14):
        box(gx,gy,34+k*19,59,71,18,carve if k%5==0 else stone,.46)
    lantern(gx,gy,314,25)
    pivot=place('Hinge',None,(gx,gy,0))
    gates.append((s,pivot))
    def attach(obj):
        obj.parent=pivot
        obj.location-=pivot.location
    for z in (32,72,172,194):
        attach(box(s*109,gy,z,218,8,7,iron,1))
        attach(box(s*109,gy+4,z+1,218,3,1.7,gold,.5))
    last=None
    for i in range(13):
        x=s*(5+i*17.4)
        h=217+71*(cos(i*pi/12)*.5+.5)
        attach(disc(x,gy,h/2+8,3.9 if i%3==0 else 2.5,h-16,iron,.6,8))
        attach(disc(x,gy,h,5.4,18,gold,sides=5,ratio=.02))
        attach(ball(x,gy,h-12,5.2,bronze))
        if last:
            attach(rod(last,(x,gy,h-26),4.2,iron))
            attach(rod((x-s*17.4,gy,72),(x,gy,32),1.7,bronze))
        last=(x,gy,h-26)
    for i in range(6):
        x=s*(22+34.8*i)
        for radius,z in ((14,140),(9,108)):
            for k in range(20):
                a,b=k*pi/10,(k+1)*pi/10
                attach(rod((x+radius*cos(a),gy,z+radius*1.63*sin(a)),(x+radius*cos(b),gy,z+radius*1.63*sin(b)),1,iron,6))
    for r in (62,54):
        for k in range(32):
            def arc(i):
                a=pi*i/32
                return (s*(3+r*sin(a)),gy+8,142+r*cos(a))
            attach(rod(arc(k),arc(k+1),1.8,gold))
    for k in range(7):
        a=(k+1)*pi/8
        attach(rod((s*8,gy+8,142),(s*54*sin(a),gy+8,142+54*cos(a)),2.1,bronze))

lens=camera((0,2600,510),(0,0,260),lens=28)
def clamp(v):
    return min(1,max(0,v))
def smooth(t):
    return t*t*(3-2*t)

def stage(frame):
    t=(frame-1)/107
    swing=smooth(clamp((frame-15)/37))
    for sign,pivot in gates:
        pivot.rotation_euler.z=-sign*1.47*swing
    # A low crane starts above the forecourt and glides between the opening
    # gates. The last 45 frames tighten on the minute hand at midnight.
    progress=smooth(clamp((frame+4)/101.6))
    y=2660-2023*progress
    x=-105*(1-smooth(clamp(frame/54)))
    height=449-252*smooth(clamp(frame/64))+36*smooth(clamp((frame-64)/32))
    lens.data.lens=26.5+14*smooth(clamp((frame-57)/39))
    lens.location=xyz(x,y,height)
    lens.rotation_euler=(xyz(0,217,268+107*smooth(clamp((frame-22)/73)))-lens.location).to_track_quat('-Z','Y').to_euler()
    # The final five seconds of the clock pass as the gates open.
    a=-.52*(1-smooth(t))
    hand.rotation_euler=(0,a,0)
    burst=max(0,1-abs(frame-62)/3, .5-abs(frame-67)/6)
    flash.data.energy=19000*burst
    for material,tint,lux in panes:
        pane=material.node_tree.nodes.get('Principled BSDF').inputs
        pane['Emission Strength'].default_value=lux if frame<65 else 0
        pane['Base Color'].default_value=(*color(tint if frame<65 else '142032'),1)
    scene.view_settings.exposure=-1.1+burst*.91
    scene.frame_set(frame)

if __name__ == '__main__':
    argv=sys.argv[sys.argv.index('--')+1:]
    output=Path(argv[0])
    output.mkdir(parents=True,exist_ok=True)
    scene.cycles.samples=int(argv[1])
    frames=range(1,97) if len(argv)==2 else map(int,argv[2:])
    for frame in frames:
        stage(frame)
        scene.render.filepath=str(output/f'gate-{frame:03d}.png')
        bpy.ops.render.render(write_still=True)
