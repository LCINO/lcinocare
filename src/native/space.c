// LcinoCare — prints "total free" in bytes for the volume a path is on, with
// the same numbers System Settings shows. Free counts the space macOS clears by
// itself when it is needed (old snapshots, cached cloud files), which df leaves
// out. Built by scripts/build-native.js.

#include <CoreFoundation/CoreFoundation.h>
#include <stdio.h>
#include <string.h>

static long long ask(CFURLRef url, CFStringRef key) {
  CFNumberRef n = NULL;
  long long v = -1;
  if (CFURLCopyResourcePropertyForKey(url, key, &n, NULL) && n) {
    CFNumberGetValue(n, kCFNumberLongLongType, &v);
    CFRelease(n);
  }
  return v;
}

int main(int argc, char **argv) {
  const char *path = argc > 1 ? argv[1] : "/System/Volumes/Data";
  CFURLRef url = CFURLCreateFromFileSystemRepresentation(NULL, (const UInt8 *)path, (CFIndex)strlen(path), true);
  if (!url) return 1;
  long long total = ask(url, kCFURLVolumeTotalCapacityKey);
  long long plain = ask(url, kCFURLVolumeAvailableCapacityKey);
  long long roomy = ask(url, kCFURLVolumeAvailableCapacityForImportantUsageKey);
  CFRelease(url);
  // some drives (network, exFAT) answer 0 for the second kind
  long long avail = roomy > plain ? roomy : plain;
  if (total <= 0 || avail < 0) return 1;
  printf("%lld %lld\n", total, avail);
  return 0;
}
