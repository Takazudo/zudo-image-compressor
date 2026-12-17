#include "src/webp/encode.h"
#include <stdlib.h>
#include <string.h>

// One invocation per reactor. Stop writing as soon as the original wins.
static unsigned char *pixels, *result;
static size_t used, capacity;
static int width, height, larger;

unsigned char *prepare(unsigned w, unsigned h, unsigned size) {
  if (pixels || !w || !h || w > 8192 || h > 8192 || w*h > 8388608 ||
      !size || size > 33554432) return NULL;
  width = w;
  height = h;
  capacity = size;
  return pixels = malloc(w*h*4);
}

static int write_chunk(const uint8_t *data, size_t n, const WebPPicture *pic) {
  if (n >= capacity - used) {
    larger = 1;
    return 0;
  }
  if (n) memcpy(result + used, data, n);
  used += n;
  return 1;
}

unsigned char *output(void) { return result; }

int encode(int lossless) {
  WebPPicture p;
  WebPConfig c;
  if (!pixels || !WebPConfigInit(&c) || !WebPPictureInit(&p)) return -1;
  c.quality = 82;
  c.lossless = lossless;
  c.method = 4;
  c.exact = 1;
  c.near_lossless = c.alpha_quality = 100;
  p.width = width;
  p.height = height;
  p.use_argb = 1;
  p.writer = write_chunk;
  int ok = WebPPictureImportRGBA(&p, pixels, width*4);
  free(pixels);
  pixels = NULL;
  if (ok && (result = malloc(capacity))) ok = WebPEncode(&c, &p);
  else ok = 0;
  WebPPictureFree(&p);
  return larger ? 0 : ok && used ? (int)used : -1;
}
