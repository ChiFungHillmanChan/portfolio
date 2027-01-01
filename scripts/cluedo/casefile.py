"""Render the original sealed-envelope shot. No player data is baked into the film."""
from pathlib import Path
import sys
sys.path.insert(0, str(Path(__file__).resolve().parent))
from studio import *

scene.render.resolution_x = 1280
scene.render.resolution_y = 720
scene.render.fps = 24
scene.cycles.max_bounces = 3
scene.cycles.diffuse_bounces = 1
scene.cycles.glossy_bounces = 1
scene.world.color = (.021, .028, .065)
scene.view_settings.exposure = -3.35
leather = finish('0b363c', .08, .43, grain=82)
vellum = finish('e9c592', .03, .5, grain=32)
fold = finish('c4915f', .06, .47, grain=18)
paper = finish('ffdfaa', .05, .47, grain=60)
pressed = finish('c39146', .6, .28)
gilt = finish('edc26a', .63, .24)
wax = finish('951019', .17, .31, grain=5)
ruby = finish('bd1721', .19, .31)
midnight = finish('071c36', .15, .29, grain=12)
lapis = finish('006390', .27, .22)
ink = finish('112035', .51, .14)
grey = finish('7197aa', .61, .16)
flat = finish('462616', .03, .64)

def polygon(points, material, parent=None):
    mesh = bpy.data.meshes.new('Paper fold')
    mesh.from_pydata([xyz(*p) for p in points], [], [tuple(reversed(range(len(points))))])
    mesh.materials.append(material)
    obj = place('Crease', mesh, (0,0,0))
    obj.parent = parent
    return obj

def circle(x,y,z,r,width,mat,n=48):
    for i in range(n):
        a = 2*pi*i/n
        b = 2*pi*(i+1)/n
        rod((x+r*cos(a),y+r*sin(a),z),(x+r*cos(b),y+r*sin(b),z),width,mat,6)

def diamond(x,y,z,w,d,mat,parent=None):
    obj = polygon([(x-w,y,z),(x,y-d,z),(x+w,y,z),(x,y+d,z)],mat,parent)
    return obj

def attach(parent, start):
    for child in list(scene.collection.objects)[start:]:
        if child is not parent and child.parent is None:
            child.parent = parent

# A gilded leather blotter, a pen, an ink bottle and a ticking fob watch
# just beyond the envelope. All parts are three-dimensional at actual scale.
box(0,0,-1.2,100,65,2,walnut,.22)
box(0,0,-.1,53,27,.24,leather,.1)
for r,t in [(0,.055),(.18,.022),(.51,.047)]:
    border(0,0,.023,52-2*r,26-2*r,t,.005,pressed)
for u in (-1,1):
    for v in (-1,1):
        x,y = u*23.8,v*10.75
        border(x,y,.028,1.95,1.95,.075,.008,gilt,pi/4)
        diamond(x,y,.035,.54,.54,gilt)
        for a in range(4):
            box(u*(22.2-a*.5),v*11.63,.025,.31,.31,.01,gilt,angle=pi/4)
        for i in range(48):
            box(u*(.25+i*.47),v*12.67,.03,.15,.025,.004,pressed)
# Fob watch.
wx,wy = -3.15,7.25
disc(wx,wy,.47,2.34,.82,brass,.14,64)
disc(wx,wy,.9,2.19,.16,gilt,.07,64)
disc(wx,wy,.98,1.96,.09,ivory,.045,64)
circle(wx,wy,1.04,1.62,.016,gold)
for k in range(60):
    a = k*pi/30
    box(wx+1.79*cos(a),wy+1.79*sin(a),1.04,.23 if k%5==0 else .095,.031,.014,flat,angle=a)
for angle,length in [(3.78,1.07),(5.4,1.52)]:
    rod((wx,wy,1.05),(wx+length*cos(angle),wy+length*sin(angle),1.06),.047,onyx)
second = place('Sweep hand',None,(wx,wy,1.1))
box(.65,0,0,1.9,.046,.024,wax).parent = second
disc(wx,wy,1.13,.111,.11,pressed,.03)
circle(wx-2.6,wy,.5,.5,.062,gold)
for i in range(32):
    x = wx-3-i*.27
    y = wy+.75*sin(i*.28)+i*.075
    circle(x,y,.12 + i%2*.016,.159,.037,gold,10)
# Pen with contrasting gold ferrules.
pen = place('Fountain pen, gold nib',None,(18.1,.4,.51))
start = len(scene.collection.objects)
rod((0,-6.9,0),(0,5.52,0),.47,ink,32)
ball(0,-6.9,0,.47,ink)
for y,thick in [(-6.89,.34),(-1.96,.29),(-1.57,.095),(4.55,.35),(5.55,.22)]:
    rod((0,y-thick/2,0),(0,y+thick/2,0),.49,gilt,24)
rod((0,-6.9,.45),(0,-3.5,.68),.095,gilt)
ball(0,-3.5,.68,.16,pressed)
polygon([(-.42,5.65,0),(.42,5.65,0),(.46,6.34,0),(0,7.72,0),(-.46,6.34,0)],gilt)
rod((0,6.35,.021),(0,7.73,.021),.017,onyx)
disc(0,6.42,.034,.072,.024,onyx)
attach(pen,start)
pen.rotation_euler.z = -.24
# Glass ink bottle and polished stopper.
for z,r,h,mat in [(.5,1.81,.84,iron),(1.5,1.67,1.85,ink),(2.8,1.05,.83,grey),
                  (3.17,1.08,.19,brass),(3.49,1.21,.48,gilt),(3.87,1.05,.39,iron)]:
    disc(14.7,-9.3,z,r,h,mat,.093,8)
for x,y,angle in [(-17,-9,.16),(-16,-8,-.04)]:
    box(x,y,.24,15,10,.27,fold,.12,angle)
    border(x,y,.39,14,9,.08,.019,gold,angle)

# Pocket with a real hinge along the far edge. The cards slide behind the
# front fold, then spread free of the mouth while the wax seal turns over.
origin = (6.1,1.84,.055)
envelope = place('The case',None,origin)
envelope.rotation_euler.z = -.085
start = len(scene.collection.objects)
box(0,0,.06,18.8,11.7,.105,fold,.05)
border(0,0,.12,18.5,11.4,.085,.012,pressed)
polygon([(-9.4,-5.85,.59),(-.5,1,.59),(-9.4,5.85,.59)],vellum)
polygon([(9.4,-5.85,.59),(9.4,5.85,.59),(.5,1,.59)],vellum)
polygon([(-9.4,5.85,.62),(-3.2,-.15,.62),(3.2,-.15,.62),(9.4,5.85,.62)],paper)
for sign in [-1,1]:
    rod((sign*9.4,5.85,.63),(sign*3.2,-.15,.63),.023,pressed)
    rod((sign*9.39,5.8,.32),(sign*9.39,-5.82,.32),.037,fold)
    for a in range(3):
        box(sign*(8.28-a*.52),5.23,.642,.32,.32,.016,pressed,angle=pi/4)
box(0,5.57,.64,17.96,.055,.014,pressed)
box(0,5.38,.64,12.62,.028,.014,pressed)
attach(envelope,start)
flap = place('Hinged flap',None,(0,-5.85,.14))
flap.parent = envelope
start = len(scene.collection.objects)
polygon([(-9.4,0,0),(9.4,0,0),(2.43,6.76,0),(-2.43,6.76,0)],vellum)
for s in [-1,1]:
    rod((s*9.21,.045,.018),(s*2.15,6.75,.018),.049,gilt)
    rod((s*8.67,.03,.018),(s*1.88,6.65,.018),.021,pressed)
# Cast wax, uneven at the edges, stamped with the eight-point house crest.
for i in range(19):
    a = i*2*pi/19
    ball(1.42*cos(a),6.05+1.42*sin(a),.19,rng.uniform(.27,.42),wax,(1.3,1,.46))
disc(0,6.05,.22,1.58,.35,wax,.112,48)
disc(0,6.05,.402,1.36,.067,ruby,.029,48)
circle(0,6.05,.447,1.24,.043,pressed)
for i in range(8):
    a=i*pi/4
    box(.66*cos(a),6.05+.66*sin(a),.457,(.8 if i%2==0 else .44),.11,.055,gilt,.018,a)
diamond(0,6.05,.49,.55,.55,gilt)
diamond(0,6.05,.5,.32,.32,ruby)
attach(flap,start)
cards=[]
for k in [-1,1,0]:
    card = place('Evidence',None,(0,0,0))
    card.parent=envelope
    # Include the raised gold details in the thickness of each stacked card.
    card.scale.z = .72
    start=len(scene.collection.objects)
    box(0,0,0,5.60,8.93,.085,gilt,.04)
    box(0,0,.05,5.47,8.79,.019,midnight)
    for w,d,h in [(5.21,8.53,.055),(4.97,8.29,.028)]:
        border(0,0,.067,w,d,h,.009,gilt)
    for x in (-2.03,2.03):
        for y in (-3.69,3.69):
            diamond(x,y,.082,.34,.34,gilt)
            diamond(x,y,.086,.17,.17,lapis)
    for i in range(28):
        a=2*pi*i/28
        length=1.08 if i%2==0 else .74
        box(1.48*cos(a),1.48*sin(a),.083,length,.049,.009,gilt,angle=a)
    circle(0,0,.09,1.15,.039,gilt)
    circle(0,0,.089,2.02,.013,brass)
    for y in (-2.44,2.44):
        diamond(0,y,.092,.36,.66,gilt)
    diamond(0,0,.103,.91,1.41,gilt)
    diamond(0,0,.108,.75,1.23,lapis)
    diamond(0,0,.114,.43,.77,midnight)
    diamond(0,0,.12,.28,.53,gilt)
    attach(card,start)
    cards.append((k,card))

# Soft practical light from a desk lamp, with a blue window light behind.
light(12.5,10,27,11,'ffce89',16,(5,1,0))
light(-10,-14,15,4,'70caff',11,(1,1,0))
rim = light(25,-6,8,2.2,'ffd7a1',9,(6,0,0))
cam = camera((-5,35,54),(0,0,0),lens=44)
cam.data.clip_start=.01

def ease(frame,start,end):
    t = max(0,min(1,(frame-start)/(end-start)))
    return t*t*(3-2*t)

def shot(frame):
    approach = ease(frame,-8,56)
    opened = ease(frame,7,26)
    # The paper spine folds flat against the desk as the flap swings back.
    flap.location.z = (.653 - .513*opened)/100
    flap.rotation_euler.x = -.016 - (pi - .016)*opened
    # Keep the stack flat between the lining and the front fold. The flap
    # is down by frame 26, before the leading edge reaches the hinge.
    slide = ease(frame,20,40)
    lift = ease(frame,39,46)
    fan = ease(frame,41,53)
    for i,(k,card) in enumerate(cards):
        x = k*4.88*fan
        y = .18-6.23*slide + abs(k)*.83*fan
        z = .19+i*.14+.72*lift
        card.location = xyz(x,y,z)
        card.rotation_euler.z = -.29*k*fan
    second.rotation_euler.z = -.38 - frame*pi/720
    cam.location = xyz(-5.8 + 6.1*approach,33-18*approach,54-3.8*approach)
    target = xyz(0.6,-.73*approach,0)
    cam.rotation_euler = (target-cam.location).to_track_quat('-Z','Y').to_euler()
    rim.location.x = .25-.055*ease(frame,12,41)
    scene.render.filepath = str(folder/f'file-{frame:03d}.png')
    bpy.ops.render.render(write_still=True)

if __name__ == '__main__':
    argv = sys.argv[sys.argv.index('--')+1:]
    folder = Path(argv[0])
    folder.mkdir(parents=True,exist_ok=True)
    scene.cycles.samples = int(argv[1])
    for frame in range(1,55) if len(argv)==2 else map(int,argv[2:]):
        shot(frame)
