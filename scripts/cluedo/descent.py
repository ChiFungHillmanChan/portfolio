"""Connect the clock and stairway with a single real camera tilt and dolly."""
from pathlib import Path
import sys
sys.path.insert(0, str(Path(__file__).resolve().parent))
import opening as exterior
from studio import *

# Capture the street camera while its geometry is in unscaled centimetres.
exterior.stage(96)
street = list(scene.objects)
street_lights = [(o.data,o.data.energy) for o in street if o.type == 'LIGHT']
last_lens = exterior.lens.data.lens
last = exterior.lens.location.copy()
initial_color = tuple(scene.world.color)
rng.seed(704)
import entrance as interior
from entrance import studio, lens, ease
from mathutils import Vector

# The street model and the board have different origins. Place the tower's
# main entrance at the hinged doors of the board. Neither the doors nor the
# camera have to jump or dissolve into a different shot when they open.
scale = 1.12
threshold = interior.entry.location.copy()
facade = place('Clock tower',None,(0,0,0))
facade.scale = (1/scale,)*3
facade.location = threshold - Vector((0,-2.23,.30))/scale
for obj in street:
    if not obj.parent:
        obj.parent = facade
hall_lights = [(o.data,o.data.energy) for o in scene.objects if o.type=='LIGHT' and o not in street]
# Keep the tabletop hedge outside the path to the doors while the shot is
# still on the street. It is below frame when the interior camera takes over.
for obj in list(scene.objects):
    if (obj.type == 'MESH' and not obj.parent and obj.location.y < threshold.y
            and abs(obj.location.x-threshold.x) < 1.6 and obj.location.z < .21):
        obj.hide_render = True
hall_color = tuple(scene.world.color)
start_pos = facade.location + last / scale
start_distance = (threshold.y - start_pos.y)*100
start_height = (start_pos.z - threshold.z)*100
start_angle = exterior.lens.rotation_euler.x - pi/2
interior.stage(1)
end_distance = (threshold.y-lens.location.y)*100
end_height = (lens.location.z-threshold.z)*100
end_lens = lens.data.lens
interior.stage(2)
end_speed = (threshold.y-lens.location.y)*100-end_distance
interior.stage(1)

def cubic(a,b,m,n,t):
    return a+(b-a)*t*t*(3-2*t)+t*(1-t)*((1-t)*m-t*n)

def stage(frame):
    # Keep the dial still for a beat, tilt while tracking down the façade,
    # then glide forward at the exact speed of the following hallway shot.
    t = frame/49
    tilt = ease(frame,4,40)
    h = start_height + (end_height-start_height)*ease(frame,7,44)
    d = cubic(start_distance, end_distance, -85, end_speed*49, t)
    angle = start_angle*(1-tilt)
    lens.data.lens = last_lens + (end_lens-last_lens)*ease(frame,1,46) - 4.5*sin(pi*t)**2
    lens.location = threshold+Vector((0,-d/100,h/100))
    lens.rotation_euler = (pi/2+angle,0,0)
    a = -.52*(1-exterior.smooth(min(1,(95+frame)/107)))
    exterior.hand.rotation_euler = (0,a,0)
    k = ease(frame,15,42)
    scene.world.color = tuple(v+(w-v)*k for v,w in zip(initial_color,hall_color))
    scene.view_settings.exposure = -1.1+.48*k
    for light,power in street_lights:
        light.energy = power*(1-k)
    for light,power in hall_lights:
        light.energy = power*k
    for obj in street:
        obj.hide_render = frame>=48
    scene.frame_set(frame)

argv = sys.argv[sys.argv.index('--')+1:]
output = Path(argv[0])
output.mkdir(parents=True, exist_ok=True)
scene.cycles.samples = int(argv[1])
frames = range(1,49) if len(argv)==2 else map(int,argv[2:])
for frame in frames:
    stage(frame)
    scene.render.filepath = str(output/f'tilt-{frame:03d}.png')
    bpy.ops.render.render(write_still=True)
