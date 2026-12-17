"""Independent pixel oracle and malformed containers. Only test data leaves Python."""
import io
import struct
import sys
import zlib
from pathlib import Path
from PIL import Image, ImageOps, ImageChops, ImageStat

root = Path(sys.argv[1])

def chunk(name, data):
    return struct.pack(">I", len(data)) + name + data + struct.pack(">I", zlib.crc32(name + data))

def png(w, h, compressed, extra=b"", depth=8, color=6, interlace=0):
    header = struct.pack(">IIBBBBB", w, h, depth, color, 0, 0, interlace)
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header) + extra +
            chunk(b"IDAT", compressed) + chunk(b"IEND", b""))

def generate():
    image = Image.new("RGBA", (96, 48))
    for y in range(48):
        for x in range(96):
            image.putpixel((x, y), (11+x*2, 79+y*3, 213-x, [0,1,127,128,254,255][x%6]))
    for i in range(1, 9):
        exif = Image.Exif()
        exif[274] = i
        image.save(root / f"rgba{i}.png", exif=exif, compress_level=0)
        image.convert("RGB").save(root / f"photo{i}.jpg", quality=98, exif=exif, progressive=i%2==0)
    # Exercise multiple restart intervals and a partial final MCU row.
    for progressive in [False, True]:
        name = "progressive" if progressive else "baseline"
        path = root / f"restart{name}.jpg"
        image.convert("RGB").crop((0,0,91,43)).save(
            path, quality=98, progressive=progressive, restart_marker_blocks=3)
        data = path.read_bytes()
        assert b"\xff\xd0" in data
        (root / f"restartOrder{name}.bad").write_bytes(
            data.replace(b"\xff\xd0", b"\xff\xd1", 1))
        (root / f"restartShort{name}.bad").write_bytes(data[:-3] + b"\xff\xd9")
    for i in [1, 2]:
        data = (root / f"photo{i}.jpg").read_bytes()
        sos = data.index(b"\xff\xda")
        start = sos + 2 + int.from_bytes(data[sos+2:sos+4], "big")
        (root / f"entropyShort{i}.bad").write_bytes(data[:start+1] + b"\xff\xd9")
        (root / f"lastByteMissing{i}.bad").write_bytes(data[:-3] + b"\xff\xd9")
        (root / f"extraEntropy{i}.bad").write_bytes(data[:-2] + b"\x00\xff\xd9")
        if i == 2:
            # Preserve complete earlier scans, but omit the final refinement.
            (root / "missingScan.bad").write_bytes(data[:data.rindex(b"\xff\xda")] + b"\xff\xd9")
    palette = Image.new("P", (97, 32))
    palette.putpalette([11,79,213,17,111,223,231,44,61,22,66,31])
    palette.putdata([x%4 for x in range(97*32)])
    palette.save(root / "palette.png", bits=2, transparency=bytes([0,1,127,255]), compress_level=0)
    gray = image.convert("L")
    gray.save(root / "gray.png", transparency=99, compress_level=0)
    image.convert("LA").save(root / "grayAlpha.png", compress_level=0)
    image.convert("RGB").save(root / "rgb.png", transparency=(11,79,213), compress_level=0)
    passes = [(0,0,8,8),(4,0,8,8),(0,4,4,8),(2,0,4,4),(0,2,2,4),(1,0,2,2),(0,1,1,2)]
    rows = b"".join(b"\0"+b"".join(bytes(image.getpixel((x,y))) for x in range(u,96,dx))
                    for u,v,dx,dy in passes for y in range(v,48,dy))
    (root / "adam.png").write_bytes(png(96,48,zlib.compress(rows,0),interlace=1))
    # High-entropy pixels, where lossless WebP is larger.
    import random
    Image.frombytes("RGBA",(8,8),random.Random(1).randbytes(256)).save(root / "small.png")
    stream = zlib.compress(bytes(5))
    jpeg = (root / "photo1.jpg").read_bytes()
    errors = {
        "overflow":png(1,1,zlib.compress(bytes(2**22))),
        "short":png(1,1,zlib.compress(bytes(4))),
        "truncated":png(1,1,stream[:-1]),
        "concat":png(1,1,stream+stream),
        "suffix":png(1,1,stream+b"x"),
        "adler":png(1,1,stream[:-1]+b"\x09"),
        "filter":png(1,1,zlib.compress(b"\x05abcd")),
        "crc":png(1,1,stream)[:-1]+b"x",
        "after":png(1,1,stream)+b"x",
        "jpegShort":jpeg[:-2],"jpegAfter":jpeg+jpeg,
        "jpegBadLength":jpeg[:4]+b"\0\1"+jpeg[6:],
        "badOrientation":png(1,1,stream,chunk(b"eXIf",b"II*\0"+bytes(10))),
        "duplicateIHDR":png(1,1,stream,chunk(b"IHDR",bytes(13))),
        "LIMIT_EXCEEDED-chunks":png(1,1,stream,chunk(b"tEXt",b"k\0v")*4096),
        "badIndex":png(1,1,zlib.compress(b"\0\1"),chunk(b"PLTE",bytes(3)),color=3),
        "ANIMATED-mpo":jpeg[:2]+b"\xff\xe2\0\x06MPF\0"+jpeg[2:],
        "LIMIT_EXCEEDED-edge":png(8193,1,stream),
        "LIMIT_EXCEEDED-area":png(4096,2049,stream),
        "UNSUPPORTED_FORMAT-profile":png(1,1,stream,chunk(b"iCCP",stream)),
        "UNSUPPORTED_FORMAT-depth":png(1,1,stream,depth=16),
        "UNSUPPORTED_FORMAT-text":b"oops",
    }
    pos=jpeg.index(b"\xff\xc0")
    errors["LIMIT_EXCEEDED-jpeg"]=jpeg[:pos+5]+b"\x20\x01"+jpeg[pos+7:]
    errors["duplicate"]=jpeg[:pos]+jpeg[pos:pos+19]+jpeg[pos:]
    for name in [b"acTL",b"fcTL",b"fdAT"]:
        errors["ANIMATED-"+name.decode()]=png(1,1,stream,chunk(name,bytes(8)))
    for key, data in errors.items():
        (root / (key+".bad")).write_bytes(data)
    Image.new("RGBA",(4096,2048),(12,42,201,1)).save(root/"limit.png")

def verify():
    for path in root.glob("*.webp"):
        original = ImageOps.exif_transpose(Image.open(path.with_suffix("")))
        result = Image.open(path)
        assert result.format == "WEBP" and result.size == original.size, path
        if path.name.endswith(".jpg.webp"):
            diff = ImageChops.difference(original.convert("RGB"),result.convert("RGB"))
            assert max(ImageStat.Stat(diff).mean) < 6, (path,ImageStat.Stat(diff).mean)
        else:
            assert result.convert("RGBA").tobytes() == original.convert("RGBA").tobytes(), path
    print("Independent Pillow verification passed",len(list(root.glob("*.webp"))))

generate() if sys.argv[2]=="generate" else verify()
