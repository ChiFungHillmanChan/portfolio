"""Continue the midnight clock shot through the doors of the actual game board."""
import os
from pathlib import Path
import sys
sys.path.insert(0, str(Path(__file__).resolve().parent))
from manor import *

scene.render.resolution_x = int(os.getenv('ASHWICK_WIDTH', '1280'))
scene.render.resolution_y = scene.render.resolution_x * 9 // 16
scene.render.fps = 24
scene.frame_end = 96
scene.cycles.max_bounces = 3
scene.cycles.diffuse_bounces = 1
scene.cycles.glossy_bounces = 1
lens = scene.camera
lens.data.type = 'PERSP'
lens.data.clip_end = 1400
lens.data.clip_start = .04
lens.data.sensor_fit = 'HORIZONTAL'
midnight = finish('082237', .08, .6, grain=3)
teal = finish('105160', .22, .42, grain=7)
oak = finish('63231a', .18, .29)
polish = finish('eac065', .78, .26, grain=7)
glass = finish('298aae', .26, .21, glow=1.6)
stone = finish('426577', .08, .44, grain=3)

# Book-matched oak veneer. The subtle grain runs vertically in the panels
# and catches the portico lanterns as the leaves turn into the house.
tree = oak.node_tree
surface = tree.nodes.get('Principled BSDF')
tex = tree.nodes.new('ShaderNodeTexNoise')
tex.inputs['Scale'].default_value = 6
tex.inputs['Detail'].default_value = 5
tex.inputs['Distortion'].default_value = .7
mapper = tree.nodes.new('ShaderNodeMapping')
mapper.inputs['Scale'].default_value = (5,1,.5)
tree.links.new(tree.nodes.new('ShaderNodeTexCoord').outputs['Generated'], mapper.inputs['Vector'])
tree.links.new(mapper.outputs['Vector'], tex.inputs['Vector'])
ramp = tree.nodes.new('ShaderNodeValToRGB')
for stop, hue, p in zip(ramp.color_ramp.elements, ('411611','893923'), (.24,.76)):
    stop.color = (*color(hue),1)
    stop.position = p
tree.links.new(tex.outputs['Fac'],ramp.inputs['Fac'])
tree.links.new(ramp.outputs['Color'],surface.inputs['Base Color'])
bump = tree.nodes.new('ShaderNodeBump')
bump.inputs['Strength'].default_value = .16
bump.inputs['Distance'].default_value = .0016
tree.links.new(tex.outputs['Fac'],bump.inputs['Height'])
tree.links.new(bump.outputs['Normal'],surface.inputs['Normal'])
threshold = (527, 1027)
x, y = threshold
# The doors are just outside the south sill of the cutaway. A pair of bronze
# rosettes replaces the clock at the edit, then splits along the centre seam.
wings = []
def group(obj, pivot):
    obj.parent = pivot
    obj.location -= pivot.location
    return obj

def rosette(u,v,z,r,m):
    o = disc(u,v,z,r,1.8,m,.35,48)
    o.rotation_euler.x = pi/2
    return o

entry = place('Portico', None, (x,y,0))
for s in (-1,1):
    pivot = place('Door hinge', None, (x+s*54,y,0))
    wings.append((s,pivot))
    pivot.parent = entry
    pivot.location -= entry.location
    # Recessed panels, studs, gilt corner details and pull rings.
    def on_door(o):
        o.parent = pivot
        o.location -= pivot.location + entry.location
        return o
    u = x+s*27
    on_door(box(u,y,64,53.9,6,128,mahogany,.6))
    for z,h in ((27,34),(67,37),(106,34)):
        for d,w,pad,m in ((3,46,0,brass),(3.75,44,2,walnut),(4.35,39,6,gold),(5,37,8,oak)):
            on_door(box(u,y+d,z,w,1.3,h-pad,m,.6))
        for dx in (-15,15):
            for dz in (-1,1):
                on_door(ball(u+dx,y+5.9,z+dz*(h/2-7),.93,polish,sides=12))
                on_door(rod((u+dx,y+5.8,z+dz*(h/2-7)),(u+dx*.64,y+5.8,z+dz*(h/2-7)),.24,brass))
                on_door(rod((u+dx,y+5.8,z+dz*(h/2-7)),(u+dx,y+5.8,z+dz*(h/2-12)),.24,brass))
    for i in (1,52):
        on_door(box(x+s*i,y+3.3,64,1.2,1.5,127,polish,.4))
    for i in range(14):
        on_door(ball(x+s*49.3,y+3.4,6+8.9*i,1.3,gold,sides=8))
    for i in range(32):
        def arc(a,r):
            return (x+s*(.6+r*sin(a)),y+6,67+r*cos(a))
        for r in (28,24):
            on_door(rod(arc(i*pi/32,r),arc((i+1)*pi/32,r),.75,polish))
    for i in range(13):
        a = (i+.5)*pi/13
        on_door(rod(arc(a,25),arc(a,27),.55,gold))
        on_door(rod(arc(a,13),arc(a,22 if i%2==0 else 18),.66,polish))
    for r,d,m in ((9,6,brass),(8,7,iron),(6.8,8,gold),(4,9,glass)):
        on_door(rosette(x+s*9.5,y+d,67,r,m))
    on_door(ball(x+s*9.5,y+10.5,65,2.2,polish))
    for i in range(36):
        def ring(a):
            return (x+s*9.5+5.5*cos(a),y+11,59+5.5*sin(a))
        on_door(rod(ring(i*pi/18),ring((i+1)*pi/18),.79,polish))
    for i in range(16):
        a = pi*i/8
        on_door(ball(x+s*9.5+7.4*cos(a),y+8.4,67+7.4*sin(a),.43,polish,sides=8))
    def outside(o):
        return group(o,entry)
    outside(box(x+s*155,y,70,200,10,170,stone,.6))
    for p in (60,82):
        for r,z,h,m in ((6,60,120,marble),(8,9,14,brass),(9,119,12,gold),(9,3,5,marble)):
            outside(disc(x+s*p,y+9,z,r,h,m,.7,12))
    for v in (18,110):
        outside(box(x+s*138,y+6,v,110,8,5,gold,.65))
    outside(box(x+s*71,y+8,63,7,8,37,iron,1))
    outside(disc(x+s*71,y+17,65,6,19,glow,sides=8,ratio=.81))
    for z in (55,75):
        outside(disc(x+s*71,y+17,z,7,4,brass,.6,8))
    outside(light(x+s*71,y+27,65,10,'ffb45d',16))
    outside(light(x+s*31,y+55,87,7,'ffbf7c',52,(u,y,66)))
outside(box(x,y,146,174,16,38,stone,2))
outside(box(x,y+12,129,180,12,5,gold,.9))
outside(box(x,y+96,0,310,187,5,midnight,.6))

# Lantern-lit gallery above the red staircase. The tall back wall descends as
# the lens clears the landing, exposing the floor behind like a theatre set.
gallery = place('Gallery', None, (x,760,0))
def back(o):
    return group(o,gallery)
back(box(x,756,68,237,6,138,teal,1))
back(box(x,759,129,244,9,8,walnut,1))
back(box(x,759,125,245,11,2,polish,.5))
# A fan of narrow clerestory windows above the fretwork.
back(box(x,750,167,244,9,78,midnight,1))
for i in range(-6,7):
    back(box(x+18*i,755,158,13,5,46,walnut,.8))
    back(box(x+18*i,758,158,10,1,42,glass))
    back(box(x+18*i,760,146,11,1,2,gold))
    back(box(x+18*i,760,167,11,1,2,gold))
    back(box(x+18*i,760,156,8,1,8,polish)).rotation_euler.y = pi/4
for s in (-1,1):
    back(box(x+s*119,888,100,6,272,205,teal))
    for z in (48,53,127):
        back(box(x+s*115,888,z,5,263,4,brass))
    for i in range(5):
        for z in (64,116):
            back(box(x+s*114,792+i*50,z,2,37,1,gold))
        for d in (-18,18):
            back(box(x+s*114,792+i*50+d,90,2,1,52,gold))
        back(box(x+s*113,792+i*50,90,2,12,12,brass)).rotation_euler.x = pi/4
        back(box(x+s*112,792+i*50,90,2,9,9,midnight)).rotation_euler.x = pi/4
    for p in (51,91):
        back(box(x+s*p,761,77,31,5,97,walnut,1))
        back(box(x+s*p,765,86,26,3,69,glass))
        for a in range(4):
            back(box(x+s*p,768,57+a*20,27,2.5,2,brass,.4))
        for a in (-5,5):
            back(box(x+s*p+a,768,88,2,2.5,75,brass,.4))
        for z in (68,88,108):
            for k in range(4):
                def point(j):
                    return (x+s*p+12*cos(j*pi/2),767,z+10*sin(j*pi/2))
                back(rod(point(k),point(k+1),.5,brass))
            back(box(x+s*p,769,z,4,1,4,polish)).rotation_euler.y = pi/4
        back(light(x+s*p,779,95,8,'64ceff',25))
for r,d,m in ((28,763,walnut),(26,765,polish),(23,767,midnight),(19,769,glass),(17,771,teal)):
    back(rosette(x,d,94,r,m))
for i in range(12):
    a = pi*i/6
    back(ball(x+21*cos(a),773,94+21*sin(a),1,glow))
    back(rod((x+24*cos(a),771,94+24*sin(a)),(x+30*cos(a),771,94+30*sin(a)),.62,polish))
for i in range(8):
    a,b = pi*i/4,pi*(i+.5)/4
    back(rod((x+15*cos(a),774,94+15*sin(a)),(x+6*cos(b),774,94+6*sin(b)),.86,polish))
    back(rod((x+6*cos(b),774,94+6*sin(b)),(x+15*cos(a+pi/4),774,94+15*sin(a+pi/4)),.86,polish))
back(ball(x,774,94,5,glow))
back(light(x,826,120,22,'ffcc91',59,(x,759,94)))
back(light(x,956,109,18,'ffc15c',90,(x,882,2)))

# The star of the landing reappears in the case file at the centre of the
# board. The same motif turns into the pointer hub in the browser.
for r,h,m in ((71,7,gold),(68,8,midnight),(60,9,brass),(57,10,teal),(28,11,midnight)):
    disc(546,560,h,r,1.6,m,.6,64)
for i in range(48):
    a = i*pi/24
    ball(546+64*cos(a),560+64*sin(a),10,2.1 if i%4==0 else 1,gold)
for i in range(8):
    a = i*pi/4
    for s in (-1,1):
        b = a+s*pi/8
        rod((546+54*cos(a),560+54*sin(a),12),(546+22*cos(b),560+22*sin(b),12),2,polish)
for s in (-1,1):
    for w in (36,20,8):
        box(546,560+s*(126-w),8,w*1.8,2,1,gold,.4)
disc(546,560,13,18,4,polish,1)
disc(546,560,17,14,6,glass,1,8,ratio=.6)
light(546,560,48,5,'43c6ff',31)
box(536,540,-70,5200,5100,10,midnight)
temporary = list(entry.children_recursive)+list(gallery.children_recursive)
lights = [(o.data,o.data.energy) for o in temporary if o.type=='LIGHT']

# Key poses in map units. Interpolate inverse focal length to remove
# perspective continuously while preserving the final framing at any distance.
poses = [
# frame, focus x,y,z, downward angle, field width, focal length
    (1,   527,1027,67, 0,   199,36),
    (16,  527, 923,65, 0,   194,30),
    (26,  527, 841,62, 4,   183,26),
    (34,  526, 811,56, 17,  207,24),
    (44,  501, 773,38, 36,  356,23),
    (57,  410, 636,20, 47,  680,24),
    (73,  518, 563, 5, 57, 1380,32),
    (90,  536, 540, 0, 62.5,2075,196),
    (96,  536, 540, 0, 62.5,2112,680),
]
def ease(f,a,b):
    v = min(1,max(0,(f-a)/(b-a)))
    return v*v*(3-2*v)

def pose(f,idx):
    i = next(i for i in range(len(poses)-1) if poses[i+1][0] >= f)
    def value(k):
        return 1/poses[k][idx] if idx == 6 else poses[k][idx]
    def tangent(k):
        if k == 0:
            return (value(1)-value(0))/(poses[1][0]-poses[0][0])
        if k == len(poses)-1 or (value(k+1)-value(k))*(value(k)-value(k-1))<=0:
            return 0
        a = (value(k)-value(k-1))/(poses[k][0]-poses[k-1][0])
        b = (value(k+1)-value(k))/(poses[k+1][0]-poses[k][0])
        return 2*a*b/(a+b)
    dt = poses[i+1][0]-poses[i][0]
    t = (f-poses[i][0])/dt
    return (value(i)*(1-t)**2*(1+2*t) + value(i+1)*t*t*(3-2*t)
            + dt*t*(1-t)*(tangent(i)*(1-t)-tangent(i+1)*t))
def stage(frame):
    a,b,c,angle,width,inv = [pose(frame,i) for i in range(1,7)]
    angle *= pi/180
    distance = width/(36*inv)
    lens.data.lens = 1/inv
    lens.location = xyz(a,b+distance*cos(angle)*studio.tilt,c+distance*sin(angle))
    lens.rotation_euler = (xyz(a,b,c)-lens.location).to_track_quat('-Z','Y').to_euler()
    for sign,pivot in wings:
        # The hall is +Y in Blender. The free edge of each door sweeps
        # toward the stairs, clear of the approaching camera and the lamps.
        pivot.rotation_euler.z = -sign*1.5*ease(frame,1,24)
    for lamp,watt in lights:
        lamp.energy = watt*(1-ease(frame,31,41))
    gallery.location.z = -2.2*ease(frame,34,53)
    entry.location.z = -2*ease(frame,34,45)
    for o in temporary:
        o.hide_render = frame >= 54
    scene.view_settings.exposure = -.62+.29*ease(frame,1,48)
    scene.frame_set(frame)

if __name__ == '__main__':
    argv = sys.argv[sys.argv.index('--')+1:]
    output = Path(argv[0])
    output.mkdir(parents=True, exist_ok=True)
    scene.cycles.samples = int(argv[1])
    frames = range(1,97) if len(argv)==2 else map(int,argv[2:])
    for frame in frames:
        stage(frame)
        scene.render.filepath = str(output/f'hall-{frame:03d}.png')
        bpy.ops.render.render(write_still=True)
