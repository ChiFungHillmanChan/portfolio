"""Bake the furnished cutaway at 2×. Blender's camera and the browser share map.js."""
from pathlib import Path
import sys
import subprocess
import json

root = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(Path(__file__).resolve().parent))
import studio
from studio import *

# Orthographic projection keeps the floor square at any display scale.
studio.tilt = .887
slope = sqrt(1 - studio.tilt ** 2)
cx, cy = 536, 540
camera((cx,cy + slope*studio.tilt*1600,studio.tilt*1600), (cx,cy,0), 1080)
board = root / 'portfolio/public/games/cluedo/map.js'
model = subprocess.check_output(['node', '--input-type=module', '-e',
    f"import {{BOUNDS,DOORS,TILES,coordinates}} from '{board.as_uri()}';"
    "console.log(JSON.stringify([BOUNDS,DOORS,TILES.map(coordinates)]));"])
rooms, doors, tiles = json.loads(model)
wall_colors = ['347b79','8e383b','43947f','752e33','21635a','315269','28665d','36527a','80402a']
cornice = finish('835535',.33,.31,grain=8)
sand = finish('f6da9c',.22,.36)
porcelain = finish('fff8e6',.1,.24)
lampblue = finish('92cee5',glow=2.6)
planks = [finish(c,.05,.39,grain=3) for c in ['965134','8a4728','bd7041','a55c34','af673a']]
stone = [finish(c,.17,.38,grain=1.2) for c in ['728789','829793','688087','789194','859d98']]
velvet = finish('152a42',.08,.7,grain=7)
marble = finish('ddd5c7',.09,.26,grain=2.6)
fascia = finish('132e41',.2,.5,grain=5)
scene.world.color = (.035, .058, .115)
def panel(x0,y0,x1,y1,n,side):
    # Low cutaway sill in front, panelled wall at the back.
    w, d = x1-x0, y1-y0
    h = [67 if n<3 else 44,30,10,30][side]
    x,y = x0+w/2,y0+d/2
    if max(w,d) < 2:
        return
    dx, dy = (0,8) if side%2==0 else (8,0)
    box(x,y,h/2,w+dx,d+dy,h,wall_colors[n],.6)
    for z,depth,height,mat in [(4,2,8,mahogany),(9,3,1.7,brass),(h,2.8,4,walnut),(h+2.8,1,1.8,gold)]:
        box(x,y,z,w+dx+depth,d+dy+depth,height,mat,.65)
    if side==0:
        for z,mat in [(25,brass),(28,mahogany),(h-7,gold)]:
            box(x,y,z,w,10,2,mat,.42)
        for k in range(int(w//22)+1):
            box(x0+k*22,y+4.6,16,2,1.5,15,mahogany,.3)
    if h > 12:
        for px,py in [(x0,y0),(x1,y1)]:
            box(px,py,h*.5,11,11,h,mahogany,.7)
            box(px,py,h+1,13,13,6,gold,1)
            box(px,py,h+5,9,9,2,walnut,.45)

def window(x,y,width=48,short=False):
    if short:
        box(x,y,27,width+6,6,34,walnut,1)
        box(x,y+3.3,27,width,1.5,28,lampblue)
        for offset in (-.5,-.25,0,.25,.5):
            box(x+offset*width,y+4.5,27,1.5,2,29,brass,.3)
        for z in (13,27,41):
            box(x,y+4.5,z,width,2.6,1.7,brass,.4)
        light(x,y+8,33,7,'83d7ff',width,(x,y+51,0))
        return
    box(x,y,40,width+9,6,51,walnut,1.5)
    box(x,y+3.3,41,width,1.5,43,lampblue)
    for offset in (-.5,-.25,0,.25,.5):
        box(x+offset*width,y+4.5,41,1.6,2.5,44,brass,.25)
    for z in (19,36,51,63):
        box(x,y+4.5,z,width,2.6,1.7,brass,.4)
    box(x,y+4,15,width+8,10,4,sand,.65)
    light(x,y+12,54,8,'98dfff',width,(x,y+60,0))

def rug(x,y,w,d,mat):
    box(x,y,.78,w,d,1.5,mat,.7)
    for margin,size,trim in [(2,1.5,'e5b567'),(5,.75,'e5b567'),(10,1.5,'db9b56'),(12,.85,'deb870')]:
        border(x,y,1.65,w-margin*2,d-margin*2,size,.3,trim)
    for sx in (-1,1):
        for sy in (-1,1):
            box(x+sx*(w/2-17),y+sy*(d/2-17),1.95,8,8,.35,'c7954c',angle=pi/4)
    for size,trim in [(min(w,d)*.44,'d7a260'),(min(w,d)*.39,mat),(min(w,d)*.21,'d7a260')]:
        box(x,y,1.78+(1-size/200),size,size,.23,trim,angle=pi/4)

def room(n):
    x0,y0,x1,y1 = rooms[n]
    w,d = x1-x0,y1-y0
    x,y = x0+w/2,y0+d/2
    box(x,y,-3,w,d,5.7,mahogany)
    if n in (0,2,7):
        count = 10 if n==7 else 11
        rows = round(count*d/w)
        for u in range(count):
            for v in range(rows):
                dark = ['28515a','', '1a3841','','','','','536476'][n]
                mat = marble if (u+v)%2 else dark
                box(x0+(u+.5)*w/count, y0+(v+.5)*d/rows, -.65, w/count-.65, d/rows-.65, 1.3, mat,.35)
    else:
        rows = round(d/11)
        for v in range(rows):
            start = x0
            while start < x1:
                wid = min(x1-start, rng.uniform(48,100))
                box(start+wid/2,y0+(v+.5)*d/rows,-.5,wid-.3,d/rows-.4,1,rng.choice(planks),.25)
                start += wid
    rear = y0 if n<3 else y0+20
    for side in range(4):
        fixed = [rear,x1,y1,x0][side]
        begin,end = (x0,x1) if side%2==0 else (rear,y1)
        cuts = []
        for u,v in doors[n]:
            px,py = 84.5+38.5*u,61+38.4*v
            axis,perp = (px,py) if side%2==0 else (py,px)
            # A recessed entry bridges the wider west landing of the library.
            if n==5 and side==3 and u==16:
                box(738,py,0,42,34,2,walnut,.6)
                box(738,py,1,42,25,1,'703437')
                for sign in (-1,1):
                    box(738,py+sign*14,2,42,2,2,gold)
                cuts.append(py)
            elif abs(perp-[y0,x1,y1,x0][side])<21 and begin<axis<end:
                cuts.append(axis)
        length = begin
        for cut in sorted(cuts)+[end+18]:
            if side%2==0:
                panel(length,fixed,cut-18,fixed,n,side)
            else:
                panel(fixed,length,fixed,cut-18,n,side)
            if cut<end:
                loc = (cut,fixed) if side%2==0 else (fixed,cut)
                box(*loc,1,35 if side%2==0 else 11,11 if side%2==0 else 35,2,gold,.5)
            length = cut+18
    light(x-10,y-18,170,24,'ffdb90',138,(x,y,0))
    if n != 5:
        for s in [-1,1]:
            window(x+s*w*.28,rear+5,w*(.19 if n<3 else .17), n>=3)

def chair(x,y,angle,mat='a93834',s=1):
    def local(left,front,z,w,d,h,m,bev=0):
        box(x+s*(left*cos(angle)-front*sin(angle)), y+s*(left*sin(angle)+front*cos(angle)),
            z*s,w*s,d*s,h*s,m,bev*s,angle)
    for u in (-11,11):
        for v in (-11,11):
            local(u,v,11,3.4,3.4,22,walnut,1)
    local(0,0,21,28,28,6,mahogany,2)
    local(0,1,26,27,25,6,mat,2.5)
    local(0,-13,36,29,6,34,mahogany,2)
    local(0,-11,42,23,7,17,mat,2)
    local(0,-14,54,31,7,3,gold,1)

def table(x,y,w,d,h,mat=walnut):
    for sx in (1,-1):
        for sy in (1,-1):
            u,v=x+sx*(w/2-7), y+sy*(d/2-7)
            disc(u,v,h/2,3.7,h,walnut,.8,12,.8)
            ball(u,v,h*.64,4.4,brass)
    box(x,y,h-7,w-6,d-6,10,mahogany,1.5)
    box(x,y,h-3,w-1,d-1,2,gold,.55)
    box(x,y,h,w,d,5,mat,1.7)

def candles(x,y,z):
    disc(x,y,z+1,6,2,gold,.6)
    disc(x,y,z+10,1.6,20,gold)
    rod((x-7,y,z+13),(x+7,y,z+13),1,gold)
    for i in (-7,0,7):
        bottom = z+13+(6 if i==0 else 0)
        disc(x+i,y,bottom,2.7,3,gold)
        disc(x+i,y,bottom+6,1.7,10,ivory)
        ball(x+i,y,bottom+12,1.4,glow,(1,1,2.4))
    light(x,y,z+33,8,'ffb44a',12)

def fireplace(x,y):
    box(x,y,28,86,24,56,mahogany,2)
    box(x,y+12,22,59,3,40,onyx,1)
    for sx in (-1,1):
        box(x+sx*34,y+10,26,10,13,50,sand,1.3)
        box(x+sx*34,y+10,4,14,16,8,brass,1)
    box(x,y,53,96,31,6,ivory,1.8)
    box(x,y+16,2,72,30,4,onyx,1)
    for _ in range(18):
        ball(x+rng.uniform(-22,22),y+19,rng.uniform(7,14),rng.uniform(2,6),rng.choice([amber,glow]),(1,.75,2.1))
    light(x,y+29,18,19,'ff6d1c',16)
    candles(x-29,y,56)
    candles(x+29,y,56)

def sofa(x,y,angle=0):
    def cushion(u,v,z,w,d,h,m,bev):
        box(x+u*cos(angle)-v*sin(angle),y+u*sin(angle)+v*cos(angle),z,w,d,h,m,bev,angle)
    cushion(0,0,10,112,46,13,walnut,5)
    cushion(0,-18,34,112,13,42,'173e32',6)
    for u in (-31,0,31):
        cushion(u,3,21,31,38,15,'3e7552',6)
        cushion(u,-11,39,31,16,26,'356b49',7)
    for u in (-53,53):
        cushion(u,0,28,12,48,25,'27523d',5)
        cushion(u,0,40,13,49,6,gold,2)

def bookshelf(x,y,w):
    box(x,y,30,w,22,60,mahogany,1)
    for z in (5,23,41):
        box(x,y+10,z,w,18,2,gold,.5)
        px=x-w/2+3
        while px<x+w/2-5:
            thick=rng.uniform(2.6,5)
            height=rng.uniform(10,15)
            mat=rng.choice(['963c2e','255046','33395c','c08033','724122','693049','967144'])
            box(px,y+15,z+height/2+1,thick-.35,12,height,mat,.4)
            box(px,y+21,z+height-1,thick-.25,1,1,gold)
            px+=thick
    box(x,y,61,w+4,34,4,walnut,1)
    box(x,y+16,61,w+4,2,2,gold,.5)
    for u in (-1,1):
        box(x+u*w/2,y+15,30,3,11,60,walnut,.6)
        box(x+u*w/4,y,66,w*.36,22,6,'7d302b',.6,u*.1)
        box(x+u*w/4,y,69,w*.28,2,.5,brass,.15,u*.1)

# Outside the lit house, a lacquered cabinet with brass stringing.
box(cx,cy,-26,1080,1080,44,fascia,9)
for w,trim,depth in [(1068,gold,3),(1055,brass,2),(1047,brass,1),(1034,'1b4051',7)]:
    border(cx,cy,-3,w,w+7,depth,2,trim)
# Clipped shrubs in the unplayable spaces around the estate.
def hedge(x,y,w,d):
    box(x,y,-1,w,d,5,brass,1)
    box(x,y,2,w-4,d-4,6,'133d34',2)
    for i in range(int(w*d/125)):
        r=rng.uniform(4,9)
        bx=x+rng.uniform(-w*.43,w*.43)
        by=y+rng.uniform(-d*.37,d*.37)
        ball(bx,by,6,r,rng.choice(['1d5347','225f4b','142f35','286843']),sides=8)
        if i%15==0:
            ball(bx,by,6+r,2.4,'d18360',sides=6)

for dims in [(526,55,135,36),(166,407,160,25),(58,385,28,63),(901,253,183,24),
             (986,330,28,34),(738,717,28,29),(48,699,26,60),(49,755,28,24),
             (383,1012,28,51),(663,1012,26,51),(890,1051,240,21),(175,1050,243,21),
             (526,1050,192,21)]:
    hedge(*dims)
for x in (24,1048):
    for y in (24,1056):
        box(x,y,0,23,23,4,brass,1,pi/4)
        box(x,y,3,16,16,3,onyx,1,pi/4)
        disc(x,y,6,5,5,gold,1,8)
for a,b in tiles:
    x,y=a*1072,b*1080
    box(x,y,-2,37.55,37.5,4,rng.choice(stone),1.45)
    box(x,y,.1,5.5,5.5,.18,gold,.1,pi/4)
# Raised corridor inlays and a sapphire court in the middle.
box(546.5,560.2,0,190,266,9,mahogany,3)
box(546.5,560.2,5,182,256,3,velvet,1)
border(546.5,560.2,7,184,258,3,2,gold)
border(546.5,560.2,7,172,246,1,1,brass)
for n in range(9):
    room(n)

# Porcelain kitchen with copper stock pots and an island.
for x in (74,122,170,218,266):
    table(x,76,47,43,44,marble)
    box(x,96,30,38,3,18,'43726b',.75)
    ball(x,99,33,2.4,brass)
box(171,76,48,64,36,4,iron,2)
for x in (156,186):
    for y in (68,83):
        disc(x,y,51,7,3,onyx,.6)
        disc(x,y,53,4,1,brass)
for y in (123,170,217):
    table(69,y,38,46,43,'456964')
    disc(69,y,57,15,24,brass,1.8)
    disc(69,y,70,16,3,gold,1)
    ball(69,y,73,4,iron)
    rod((49,y,64),(89,y,64),1.7,gold)
table(183,187,109,64,42,walnut)
box(159,185,46,44,40,3,sand,1,.12)
for i in range(7):
    ball(151+i*2,179+i*2,4+48,5.5,rng.choice(['f77f22','d74426','638633']),(.75,1.26,.76))
for j in range(5):
    disc(214,180,46+j*2,14,2,porcelain,.6)
for y in (152,216):
    lamp(270,y,5)
plant(77,278,0,.75)

# Ballroom. Grand piano, an inlaid dance floor, palms and a brass chandelier.
rug(528,240,180,155,'6e1f2c')
for x in (410,644):
    plant(x,159,0,1.04)
    lamp(x,316)
for x,y in ((460,195),(526,195),(490,147)):
    disc(x,y,23,3,46,onyx,.7)
    disc(x,y,4,4,5,gold,.5)
box(491,192,47,93,46,22,onyx,5)
disc(475,164,48,31,22,onyx,2)
box(500,165,47,40,38,22,onyx,4)
box(491,213,46,88,18,7,gold,1)
for i in range(28):
    box(451+2.9*i,216,51,2.65,14,4,ivory,.3)
    if i%7 not in (2,6):
        box(452+2.9*i,213,54,1.7,8,4,onyx,.15)
box(491,238,17,46,19,16,mahogany,2)
box(491,238,27,45,20,8,'9d3430',3)
for r,z in ((24,65),(36,53)):
    for i in range(12):
        a=i*pi/6
        x,y=565+r*cos(a),249+r*sin(a)
        rod((565,249,73),(x,y,z),.85,gold)
        ball(x,y,z,3.8,glow,(.72,.72,1.4))
        ball(x,y,z-9,2,sand,(1,1,2.2))
disc(565,249,71,7,15,gold,2)
light(565,249,57,7,'ffba60',22)

# Conservatory. Curved plant groupings and a tiled fountain.
for x,y,s in [(790,84,1.04),(838,78,.92),(954,75,1),(989,119,.8),(975,191,1),
              (811,150,.75),(844,202,.75),(923,203,.59),(904,80,.67)]:
    plant(x,y,0,s)
for r,z,h,mat in ((38,4,8,marble),(35,9,4,gold),(31,11,3,'238d91'),(12,19,16,ivory),
                  (21,28,5,marble),(17,31,2,'279ab5'),(6,37,12,gold)):
    disc(887,148,z,r,h,mat,1,12)
ball(887,148,47,7,lampblue)
light(887,148,60,7,'93f5ff',18)

# Banquet table with upholstered dining chairs and silver place settings.
rug(204,549,271,169,'813339')
table(201,540,208,78,40)
box(201,540,43,198,20,1,'ae2337',.35)
for sign in (1,-1):
    for x in (128,175,222,269):
        chair(x,540+sign*57,pi if sign>0 else 0)
        y=540+sign*24
        disc(x,y,44,13.5,2,gold,.65)
        disc(x,y,45.5,12,2,porcelain,.7)
        disc(x,y,47,8,1,ivory)
        for d in (-16,16):
            box(x+d,y,44,1.6,19,2,ivory,.55)
    chair(201+sign*124,540,sign*pi/2)
    candles(201+sign*43,540,44)
fireplace(204,462)
for x in (70,344):
    plant(x,462,0,.83)
    lamp(x,623)
for i in range(11):
    ball(201+rng.uniform(-12,12),540+rng.uniform(-6,6),rng.uniform(47,57),5,rng.choice(['8d252c','dc3c3e','d88c42','437646']))

# Billiard room. Leather pockets, maple rails, cue and brass lamps.
rug(888,488,207,142,'1c3d48')
table(888,486,164,90,37,walnut)
box(888,486,40,145,73,3,'107749',1.3)
border(888,486,42,151,79,4,4,'164f38')
for x in (812,888,964):
    for y in (447,525):
        disc(x,y,45,5,3,onyx,.8)
for row in range(4):
    for j in range(row+1):
        ball(917+6.4*row,486+7*j-3.5*row,3.5+42,3.5,['cf2413','171820','d6891e','2e4f9c'][j])
ball(846,495,45,3.8,ivory)
rod((812,512,47),(956,463,47),1.15,sand)
for x in (786,980):
    lamp(x,489)
light(888,473,144,14,'8affbd',80,(888,488,30))

# Library. Book spines, reading desk and lamps.
for x in (819,886,953):
    bookshelf(x,652,65)
rug(874,712,167,94,'924339')
table(881,711,102,38,29)
for x in (866,884):
    box(x,711,33,17,23,3,ivory,1,.06)
for x in (826,962):
    chair(x,705,pi/2 if x>880 else -pi/2,'674331',1.06)
    lamp(x+15,671,1,10)
plant(989,728,0,.56)

# Fireside lounge.
fireplace(185,807)
rug(190,910,209,166,'87362d')
for x in (75,300):
    sofa(x,898,pi/2 if x>180 else -pi/2)
    plant(x,803,0,.78)
    lamp(x,985,0,12)
sofa(190,987,pi)
table(187,901,84,54,22)
disc(187,901,27,18,4,gold,1)
for i in range(3):
    disc(177+i*10,899+(i%2)*10,34,4,11,ivory,1)
candles(158,902,25)

# Marble hall, elevated landing, carpet runner and balustrades.
for i in range(12):
    y=886-i*8.4
    h=i*4.8+6
    box(527,y,h/2,122,9,h,marble,1)
    box(527,y,h+.6,69,9,1.5,'8a1e31',.4)
    for x in (496,558):
        box(x,y,h+1.5,2.5,9,.6,gold)
    for x in (470,584):
        disc(x,y,h+13,2,26,gold,.35)
        ball(x,y,h+13,3.5,sand,(.75,.75,1.7))
for x in (470,584):
    rod((x,890,32),(x,790,87),2.6,brass)
    disc(x,893,22,7,44,walnut,1)
    ball(x,893,48,8,gold)
rug(527,945,86,145,'8a1e31')
for x in (435,618):
    for y in (780,907,993):
        disc(x,y,6,18,12,sand,1)
        disc(x,y,39,11,62,ivory,1,12)
        disc(x,y,69,15,7,gold,.6)
        box(x,y,74,31,31,5,marble,1)
        lamp(x,y,77,6)

# Study. A writing desk and open dispatches.
rug(865,939,182,144,'513454')
chair(868,907,0,'7d1e2c',1.24)
table(868,947,135,56,35)
box(868,947,38,80,41,1,'234342',.45)
for i in range(4):
    box(867+5*i,948,39+i,22,31,.9,ivory,.2,.12*i)
rod((865,952,44),(885,936,44),1.4,gold)
lamp(818,937,38,11)
candles(920,944,38)
plant(993,881,0,.67)
bookshelf(965,884,55)
for x in (760,974):
    chair(x,961,pi/2 if x>880 else -pi/2,'612b22')
# Moonlight fills the corridors. Wall lighting is baked once for all devices.
light(305,240,900,390,'c3ddff',660,(536,540,0))
light(850,1000,650,222,'fff0ce',500,(536,540,0))
light(141,590,390,106,'94c5ff',280,(590,560,0))
scene.view_settings.exposure = -.33
if __name__ == '__main__':
    argv = sys.argv[sys.argv.index('--')+1:]
    scale = float(argv[1]) if len(argv)>1 else 2
    scene.cycles.samples = int(argv[2]) if len(argv)>2 else 48
    scene.render.resolution_x = round(1072*scale)
    scene.render.resolution_y = round(1080*scale)
    scene.render.filepath = argv[0]
    bpy.ops.render.render(write_still=True)
