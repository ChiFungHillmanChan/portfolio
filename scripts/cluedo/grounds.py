"""The estate beyond the iron gate. Geometry and weather for the opening only."""
from studio import *

# Batch the brickwork, pines and mountain ridges. Keeping the number of scene
# objects small matters more than the polygon count on the moving camera.
class Geometry:
    def __init__(self, name, palette):
        self.name, self.palette = name, palette
        self.verts, self.polys, self.indices = [], [], []

    def faces(self, verts, faces, index=0):
        offset = len(self.verts)
        self.verts.extend(xyz(*v) for v in verts)
        self.polys.extend(tuple(offset+i for i in f) for f in faces)
        self.indices.extend([index]*len(faces))

    def block(self, x,y,z,w,d,h, index=0):
        self.faces([(x+w*u/2, y+d*v/2, z+h*s/2)
                    for s in (-1,1) for u,v in [(-1,-1),(-1,1),(1,1),(1,-1)]],
                   [(3,2,1,0),(4,5,6,7),(0,1,5,4),(1,2,6,5),(2,3,7,6),(3,0,4,7)],index)

    def build(self):
        data = bpy.data.meshes.new(self.name)
        data.from_pydata(self.verts, [], self.polys)
        for mat in self.palette:
            data.materials.append(mat)
        data.polygons.foreach_set('material_index',self.indices)
        data.update()
        return place(self.name, data, (0,0,0))

def patina(mat,scale,amount):
    tree = mat.node_tree
    nodes = tree.nodes
    grain = nodes.new('ShaderNodeTexNoise')
    grain.inputs['Scale'].default_value = scale
    grain.inputs['Detail'].default_value = 4
    grain.inputs['Roughness'].default_value = .68
    bump = nodes.new('ShaderNodeBump')
    bump.inputs['Strength'].default_value = amount
    bump.inputs['Distance'].default_value = .006
    tree.links.new(nodes.new('ShaderNodeNewGeometry').outputs['Position'],grain.inputs['Vector'])
    tree.links.new(grain.outputs['Fac'],bump.inputs['Height'])
    tree.links.new(bump.outputs['Normal'],nodes.get('Principled BSDF').inputs['Normal'])
    return mat

def heavens():
    # A broad emissive cyclorama. All mapping uses physical elevation rather
    # than screen coordinates, so the moon stays put through the camera tilt.
    mat = bpy.data.materials.new('Moonlit cirrus')
    mat.use_nodes = True
    mat.use_backface_culling = True
    nodes, links = mat.node_tree.nodes, mat.node_tree.links
    def feed(socket, value):
        if hasattr(value,'node'):
            links.new(value,socket)
        else:
            socket.default_value = value

    def math(op, a,b):
        m = nodes.new('ShaderNodeMath')
        m.operation = op
        feed(m.inputs[0],a)
        feed(m.inputs[1],b)
        return m.outputs[0]

    def colours(factor, stops):
        r = nodes.new('ShaderNodeValToRGB')
        feed(r.inputs['Fac'],factor)
        r.color_ramp.interpolation = 'EASE'
        r.color_ramp.elements.remove(r.color_ramp.elements[1])
        for i,(pos,tint,gain) in enumerate(stops):
            stop = r.color_ramp.elements.new(pos) if i else r.color_ramp.elements[0]
            stop.position = pos
            stop.color = (*[gain*c for c in color(tint)],1)
        return r.outputs['Color']

    def mix(a,b,fac,mode='MIX'):
        m = nodes.new('ShaderNodeMixRGB')
        m.blend_type = mode
        for s,v in enumerate((fac,a,b)):
            feed(m.inputs[s],v)
        return m.outputs['Color']

    position = nodes.new('ShaderNodeNewGeometry').outputs['Position']
    height = nodes.new('ShaderNodeSeparateXYZ')
    feed(height.inputs[0],position)
    sky = colours(math('MULTIPLY',height.outputs['Z'],.042),
                  [(0,'a5c9df',.76),(.33,'5897be',.95),(.55,'224e82',.81),(.95,'071331',1)])
    distance = nodes.new('ShaderNodeVectorMath')
    distance.operation = 'DISTANCE'
    feed(distance.inputs[0],position)
    feed(distance.inputs[1],xyz(-1710,-3000,1260))
    r = math('MULTIPLY',distance.outputs['Value'],.0625)
    glow = colours(r,[(0,'edfbff',7),(.091,'d3eeff',5.6),(.093,'87dcff',1.35),
                      (.18,'76c8f1',.43),(.42,'49759a',.26),(1,'040b29',.4)])
    sky = mix(sky,glow,1,'ADD')
    cloud = nodes.new('ShaderNodeTexNoise')
    cloud.inputs['Scale'].default_value = .26
    cloud.inputs['Detail'].default_value = 7
    cloud.inputs['Roughness'].default_value = .62
    cloud.inputs['Distortion'].default_value = .54
    mapping = nodes.new('ShaderNodeMapping')
    mapping.inputs['Scale'].default_value = (1,1,3.2)
    feed(mapping.inputs['Vector'],position)
    feed(cloud.inputs['Vector'],mapping.outputs['Vector'])
    mist = math('MULTIPLY',math('SUBTRACT',cloud.outputs['Fac'],.415),3.2)
    sky = mix(sky,colours(r,[(.05,'a5c9e2',1),(.35,'2d5987',.65),(1,'17335a',.58)]),mist)
    shader = nodes.new('ShaderNodeEmission')
    feed(shader.inputs['Color'],sky)
    feed(nodes.get('Material Output').inputs['Surface'],shader.outputs['Emission'])
    backing = box(0,-3000.5,1050,12400,1,4200,mat)
    backing.visible_diffuse = False
    backing.visible_shadow = False
    stars = Geometry('Silver dust',[finish('e4faff',glow=x) for x in (1.8,3,5.5)])
    for _ in range(490):
        x,z = rng.uniform(-3900,3900),rng.uniform(700,1970)
        if (x+1710)**2+(z-1260)**2<310**2:
            continue
        size = rng.uniform(1.9,4.6)
        stars.block(x,-2980,z,size,1,size, rng.randrange(3))
    stars.build()

def woods():
    # Succeeding ridges become bluer and fainter with distance. The rocky
    # outline is in the mesh itself, including ledges above the forest.
    for i,(y,h,tint) in enumerate([(-2590,870,'5487a8'),(-2010,695,'356388'),(-1550,535,'274466')]):
        crags = Geometry('Foothills',[finish(tint,glow=g) for g in (.68,.75,.92)])
        prev = None
        offset = 0
        for x in range(-4096,4097,20):
            offset = offset*.85+rng.uniform(-28,28)
            z = h+100*sin(x*.004+1.9*i)+60*cos(.009*x)+53*sin(.014*x+i)+offset
            if prev:
                crags.faces([prev,(x,y,z),(x,y,-100),(x-20,y,-100)],[(0,1,2,3)],1)
                crags.faces([prev,(x,y,z),(x-90,y+8,z-115)],[(0,1,2)],rng.randrange(3))
            prev = (x,y,z)
        crags.build()
    for side in (-1,1):
        pine = Geometry('Blue spruce',[finish(c,.06,.72) for c in ('10262f','133333','1c4037','193c38')])
        def tree(x,y,h):
            # The irregular, overlapping whorls of needles have undercut
            # silhouettes, including a fringe of separate hanging boughs.
            n = 15
            pine.block(x,y,h*.36,h*.032,h*.032,h*.72)
            for j in range(11):
                z = h*(.11+j*.071)
                radius = h*(.17-j*.013)*rng.uniform(.88,1.15)
                phase = rng.random()*pi
                rim = []
                for a in range(n):
                    theta = phase+a*2*pi/n
                    depth = radius*rng.uniform(.59,1.16)
                    for heading,ratio,dz in [(theta,1,0),(theta+pi/n,.60,.045)]:
                        rim.append((x+depth*ratio*cos(heading),y+depth*ratio*sin(heading),z+h*(dz+rng.uniform(-.05,.01))))
                tip = (x,y,z+h*(.18 if j==10 else .15))
                pine.faces([tip]+rim,[(0,1+(a+1)%(2*n),a+1) for a in range(2*n)],rng.randrange(4))
        for i in range(74):
            y = rng.uniform(-1320,1420)
            x = side*rng.uniform(1140 if y<680 else 849,2760)
            tree(x,y,rng.uniform(237,766))
        for x,y,h in [(832,1415,572),(760,1170,515),(904,923,463),(1120,718,525),(1280,567,640)]:
            tree(side*x,y,h*rng.uniform(.83,1.13))
        pine.build()

def gardens():
    # An avenue of clipped yews, an ornamental pool with a tiered fountain,
    # and low limestone balustrades around the carriage court.
    limestone = patina(finish('818a8d',.17,.54),9,.23)
    water = patina(finish('4b94a4',.44,.13,glow=.36,grain=2),4,.28)
    foliage = patina(finish('224536',.03,.69,grain=4),9,.61)
    green = Geometry('Laurel hedges',[finish(c,.09,.57) for c in ('1e4c38','175145','286245','48713c')])
    for s in (-1,1):
        x,y = s*509,659
        for z,r,h,m in [(11,131,22,limestone),(22,135,6,carve),(26,124,4,water),
                        (28,38,6,limestone),(44,19,32,limestone),(61,31,9,carve),
                        (78,63,5,carve),(97,10,34,limestone),(126,35,5,carve)]:
            disc(x,y,z,r,h,m,1,32)
        for r,z in ((63,78),(35,126)):
            disc(x,y,z-9,r*.4,17,limestone,sides=32,ratio=2.4)
            disc(x,y,z+3,r-4,1,water,sides=32)
        ball(x,y,138,11,gold,(.75,.75,1.4))
        for i in range(10):
            a = pi*i/5
            for r,b in ((59,79),(32,126)):
                def jet(t):
                    return (x+(r+21*t)*cos(a),y+(r+21*t)*sin(a),b+9*t-58*t*t)
                for j in range(5):
                    rod(jet(j*.2),jet(j*.2+.2),1.05,water,6)
        light(x,y-42,52,9,'57d5e7',38)
        light(x,y+159,212,89,'7dddf9',111,(x,y,42))
        light(s*435,1432,245,125,'94c8e6',173,(s*452,1160,7))
        for v in (1230,1440,1650):
            for u in (335,519):
                center = s*u
                for z,h,r,m in ((13,26,38,limestone),(32,8,45,carve),(71,71,26,limestone),(110,9,42,carve)):
                    disc(center,v,z,r,h,m,.62,12)
                ball(center,v,141,49,foliage,(.93,.96,1.2))
                for k in range(24):
                    a = k*2*pi/24
                    p = rng.uniform(-.63,.63)
                    ball(center+37*cos(a)*cos(p),v+37*sin(a)*cos(p),142+p*51,
                         rng.uniform(13,21),foliage,sides=6)
            box(s*429,v,23,169,45,46,foliage,5)
        for i in range(16):
            v = 374+i*99
            ball(s*280,v,42,48,foliage,(1,1.2,.79),12)
            if i%3==0:
                disc(s*286,v,101,33,135,foliage,sides=12,ratio=.09)
                ball(s*286,v,171,8,foliage,sides=12)
            # Edge leaves interrupt the clipped silhouette and pick up the
            # pools of moonlight along the drive.
            for _ in range(161):
                a,b = rng.uniform(0,2*pi),rng.uniform(0,1.32)
                u = s*280+47*cos(a)*cos(b)
                t = v+57*sin(a)*cos(b)
                h = 42+37*sin(b)
                tip = (u+10*cos(a),t+10*sin(a),h+rng.uniform(2,11))
                green.faces([(u-3,t,h),(u+3,t+1,h),tip],[(0,1,2)],rng.randrange(4))
        for i in range(8):
            u = s*(385+i*100)
            box(u,970,17,100,36,32,limestone,1)
            box(u,970,85,100,41,8,carve,1)
            for j in range(4):
                disc(u-38+j*25,970,55,4.5,45,limestone,sides=8)
                ball(u-38+j*25,970,46,7,carve,(1,1,1.7),8)
        for u in (335,735,1135):
            box(s*u,970,51,44,46,100,limestone,2)
            box(s*u,970,104,56,55,10,carve,1)
            ball(s*u,970,127,19,carve)
    green.build()

carve = finish('b8ae94',.14,.38)
