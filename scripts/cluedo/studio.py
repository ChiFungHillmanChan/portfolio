"""Shared modelling helpers. Run from Blender in background mode, never at runtime."""
from math import pi, sin, cos, sqrt
import random
import bpy
import bmesh
from mathutils import Vector

rng = random.Random(704)
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = 'CYCLES'
scene.cycles.max_bounces = 5
scene.cycles.diffuse_bounces = 2
scene.cycles.glossy_bounces = 2
scene.cycles.use_denoising = True
scene.render.resolution_percentage = 100
scene.render.image_settings.file_format = 'PNG'
scene.render.image_settings.color_mode = 'RGB'
scene.render.use_persistent_data = True
scene.view_settings.view_transform = 'AgX'
scene.view_settings.look = 'AgX - Medium High Contrast'
scene.world = bpy.data.worlds.new('Night')
scene.world.color = (.12, .19, .34)
try:
    prefs = bpy.context.preferences.addons['cycles'].preferences
    prefs.compute_device_type = 'METAL'
    prefs.refresh_devices()
    if any(device.type == 'METAL' for device in prefs.devices):
        for device in prefs.devices:
            device.use = device.type == 'METAL'
        scene.cycles.device = 'GPU'
except TypeError:
    pass

def color(hexcode):
    return tuple((int(hexcode[i:i+2], 16)/255)**2.2 for i in (0, 2, 4))

materials, shapes = {}, {}
def finish(hexcode, metal=0, rough=.5, glow=0, grain=0):
    key = (hexcode, metal, rough, glow, grain)
    if key in materials:
        return materials[key]
    mat = materials[key] = bpy.data.materials.new(hexcode)
    mat.use_nodes = True
    tree = mat.node_tree
    bsdf = tree.nodes.get('Principled BSDF')
    c = (*color(hexcode), 1)
    bsdf.inputs['Base Color'].default_value = c
    bsdf.inputs['Metallic'].default_value = metal
    bsdf.inputs['Roughness'].default_value = rough
    if glow:
        bsdf.inputs['Emission Color'].default_value = c
        bsdf.inputs['Emission Strength'].default_value = glow
    if grain:
        tex = tree.nodes.new('ShaderNodeTexNoise')
        tex.inputs['Scale'].default_value = grain
        tex.inputs['Detail'].default_value = 4
        mapper = tree.nodes.new('ShaderNodeMapping')
        mapper.inputs['Scale'].default_value = (1, 8, 3)
        axes = tree.nodes.new('ShaderNodeTexCoord')
        tree.links.new(axes.outputs['Generated'], mapper.inputs['Vector'])
        tree.links.new(mapper.outputs[0], tex.inputs[0])
        ramp = tree.nodes.new('ShaderNodeValToRGB')
        for stop, value, pos in zip(ramp.color_ramp.elements, (.54, 1.23), (.26, .75)):
            stop.color = (*[v * value for v in c[:3]], 1)
            stop.position = pos
        tree.links.new(tex.outputs['Fac'], ramp.inputs[0])
        tree.links.new(ramp.outputs[0], bsdf.inputs['Base Color'])
    return mat

# World coordinates are in centimetres. Positive y points toward the viewer.
tilt = 1
def xyz(x, y, z):
    return Vector((x / 100, -y / (100 * tilt), z / 100))

def place(name, data, where):
    obj = bpy.data.objects.new(name, data)
    scene.collection.objects.link(obj)
    obj.location = xyz(*where)
    return obj

def solid(shape, pos, dims, mat, bevel=0, angle=0, sides=16, ratio=1):
    if isinstance(mat, str):
        mat = finish(mat)
    key = (shape, dims, bevel, sides, ratio)
    if key not in shapes:
        mesh = shapes[key] = bpy.data.meshes.new(shape)
        bm = bmesh.new()
        if shape == 'block':
            bmesh.ops.create_cube(bm, size=1)
        elif shape == 'globe':
            bmesh.ops.create_uvsphere(bm, u_segments=sides, v_segments=max(sides//2, 5), radius=.5)
        else:
            bmesh.ops.create_cone(bm, cap_ends=True, segments=sides, radius1=.5, radius2=.5*ratio, depth=1)
        bmesh.ops.scale(bm, verts=list(bm.verts), vec=xyz(dims[0], -dims[1], dims[2]))
        if bevel:
            bmesh.ops.bevel(bm, geom=list(bm.edges), offset=min(bevel, min(dims)*.495)/100,
                            segments=3, affect='EDGES', clamp_overlap=True)
        if shape == 'globe':
            for f in bm.faces:
                f.smooth = True
        bm.to_mesh(mesh)
        bm.free()
        mesh.materials.append(mat)
    obj = place(shape, shapes[key], pos)
    obj.material_slots[0].link = 'OBJECT'
    obj.material_slots[0].material = mat
    obj.rotation_euler.z = -angle
    return obj

def box(x, y, z, w, d, h, mat, bevel=0, angle=0):
    return solid('block', (x,y,z), (w,d,h), mat, bevel, angle)

def disc(x, y, z, r, h, mat, bevel=0, sides=24, ratio=1):
    return solid('disc', (x,y,z), (2*r,2*r,h), mat, bevel, 0, sides, ratio)

def ball(x, y, z, r, mat, dims=(1,1,1), sides=16):
    return solid('globe', (x,y,z), tuple(2*r*v for v in dims), mat, sides=sides)

def rod(a, b, r, mat, sides=10):
    span = xyz(*b) - xyz(*a)
    mid = [(i+j)/2 for i, j in zip(a,b)]
    obj = disc(*mid, r, 100 * span.length, mat, sides=sides)
    obj.rotation_euler = span.to_track_quat('Z', 'Y').to_euler()
    return obj

def light(x, y, z, power, tint, radius=20, at=None):
    data = bpy.data.lights.new('Pool', 'AREA' if at else 'POINT')
    obj = place('Light', data, (x,y,z))
    data.color = color(tint)
    data.energy = power
    if at:
        data.shape = 'DISK'
        data.size = radius/100
        obj.rotation_euler = (xyz(*at) - obj.location).to_track_quat('-Z', 'Y').to_euler()
    else:
        data.shadow_soft_size = radius/100
    return obj

def camera(pos, target, ortho=None, lens=45):
    data = bpy.data.cameras.new('Lens')
    obj = place('Camera', data, pos)
    obj.rotation_euler = (xyz(*target) - obj.location).to_track_quat('-Z', 'Y').to_euler()
    if ortho:
        data.type = 'ORTHO'
        data.ortho_scale = ortho/100
    else:
        data.lens = lens
    scene.camera = obj
    return obj

def border(x, y, z, w, d, thickness, h, mat, angle=0):
    for s in (1, -1):
        v = (d-thickness)*s/2
        u = (w-thickness)*s/2
        box(x-sin(angle)*v, y+cos(angle)*v, z, w, thickness, h, mat, angle=angle)
        box(x+cos(angle)*u, y+sin(angle)*u, z, thickness, d-thickness*2, h, mat, angle=angle)

gold = finish('e3ac50', .65, .25)
brass = finish('b7783d', .64, .3)
ivory = finish('fff0d4', .05, .26)
walnut = finish('633021', .08, .31, grain=4)
mahogany = finish('401e1d', .1, .31, grain=5)
iron = finish('162330', .52, .24)
onyx = finish('101927', .12, .23)
amber = finish('ffb953', glow=4)
glow = finish('ffeab5', glow=6)

def lamp(x, y, z=0, power=7):
    disc(x,y,z+1.5,9,3,brass,1)
    disc(x,y,z+14,1.7,28,gold)
    ball(x,y,z+18,4,gold,(1,1,1.7))
    disc(x,y,z+29,11,13,amber,sides=12,ratio=.64)
    disc(x,y,z+36,7.2,1,gold)
    ball(x,y,z+37,2,glow)
    light(x,y+2,z+28,power,'ffa452',15)

def plant(x, y, z, s=1):
    disc(x,y,z+10*s,10*s,20*s,brass,sides=12,ratio=1.36)
    disc(x,y,z+19*s,14*s,3*s,gold,1)
    disc(x,y,z+20*s,12*s,1*s,mahogany)
    for i in range(13):
        angle = i * 2.4
        length = s*rng.uniform(13,22)
        offset = s * (6+i)
        loc = (x+offset*cos(angle), y+offset*sin(angle), z+s*(50-1.6*i))
        leaf = ball(*loc, length, rng.choice(['2c7044','548148','3b9160','94b958','236752']), (1,.31,.12))
        leaf.rotation_euler = (0, -.98+.08*i, -angle)
        rod((x,y,z+19*s), loc, .85*s, '437042', 6)
