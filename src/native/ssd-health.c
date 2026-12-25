// LcinoCare — reads the health log of this Mac's built-in SSD and prints it
// as JSON. With "writes" it lists how much each of the user's own processes has
// written since it started, as "pid bytes" lines. It only reads, needs no
// admin rights, and leaves out the serial number. macOS keeps these numbers behind an IOKit plug-in that a script
// cannot call, hence this small program. Built by scripts/build-native.js.

#include <IOKit/IOKitLib.h>
#include <IOKit/IOCFPlugIn.h>
#include <IOKit/IOBSD.h>
#include <CoreFoundation/CoreFoundation.h>
#include <libproc.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

// Apple ships the plug-in without a header; the ids and layout are the ones
// smartmontools has used for years.
#define CLIENT_TYPE CFUUIDGetConstantUUIDWithBytes(NULL, 0xAA, 0x0F, 0xA6, 0xF9, 0xC2, 0xD6, 0x45, 0x7F, 0xB1, 0x0B, 0x59, 0xA1, 0x32, 0x53, 0x29, 0x2F)
#define INTERFACE_ID CFUUIDGetConstantUUIDWithBytes(NULL, 0xCC, 0xD1, 0xDB, 0x19, 0xFD, 0x9A, 0x4D, 0xAF, 0xBF, 0x95, 0x12, 0x45, 0x4B, 0x23, 0x0A, 0xB6)

typedef struct {
  IUNKNOWN_C_GUTS;
  UInt16 version;
  UInt16 revision;
  IOReturn (*SMARTReadData)(void *self, void *log); // 512 bytes, NVMe log page 02h
} SmartInterface;

// 16-byte little-endian counters; a double is exact far beyond real values.
static double counter(const UInt8 *p) {
  double v = 0;
  for (int i = 15; i >= 0; i--) v = v * 256 + p[i];
  return v;
}

static int internal(io_service_t s) {
  CFTypeRef d = IORegistryEntrySearchCFProperty(s, kIOServicePlane, CFSTR("Protocol Characteristics"), kCFAllocatorDefault, kIORegistryIterateRecursively | kIORegistryIterateParents);
  int yes = 0;
  if (d && CFGetTypeID(d) == CFDictionaryGetTypeID()) {
    CFTypeRef where = CFDictionaryGetValue(d, CFSTR("Physical Interconnect Location"));
    yes = where && CFGetTypeID(where) == CFStringGetTypeID() && CFStringCompare(where, CFSTR("Internal"), 0) == kCFCompareEqualTo;
  }
  if (d) CFRelease(d);
  return yes;
}

static int readLog(io_service_t s, UInt8 log[512]) {
  IOCFPlugInInterface **plug = NULL;
  SInt32 score = 0;
  if (IOCreatePlugInInterfaceForService(s, CLIENT_TYPE, kIOCFPlugInInterfaceID, &plug, &score) != kIOReturnSuccess || !plug) return 0;
  SmartInterface **smart = NULL;
  int ok = 0;
  if ((*plug)->QueryInterface(plug, CFUUIDGetUUIDBytes(INTERFACE_ID), (LPVOID *)&smart) == S_OK && smart) {
    memset(log, 0, 512);
    ok = (*smart)->SMARTReadData(smart, log) == kIOReturnSuccess;
    (*smart)->Release(smart);
  }
  IODestroyPlugInInterface(plug);
  return ok;
}

static int listWrites(void) {
  int size = proc_listallpids(NULL, 0) + 64;
  pid_t *pids = calloc(size, sizeof(pid_t));
  if (!pids) return 1;
  int n = proc_listallpids(pids, size * (int)sizeof(pid_t));
  for (int i = 0; i < n; i++) {
    struct rusage_info_v2 r; // refused for other users' processes
    if (proc_pid_rusage(pids[i], RUSAGE_INFO_V2, (rusage_info_t *)&r) == 0 && r.ri_diskio_byteswritten > 0)
      printf("%d %llu\n", pids[i], r.ri_diskio_byteswritten);
  }
  free(pids);
  return 0;
}

int main(int argc, char **argv) {
  if (argc > 1 && strcmp(argv[1], "writes") == 0) return listWrites();
  CFMutableDictionaryRef match = IOServiceMatching("IOService");
  CFMutableDictionaryRef props = CFDictionaryCreateMutable(NULL, 0, &kCFTypeDictionaryKeyCallBacks, &kCFTypeDictionaryValueCallBacks);
  CFDictionarySetValue(props, CFSTR("NVMe SMART Capable"), kCFBooleanTrue);
  CFDictionarySetValue(match, CFSTR("IOPropertyMatch"), props);
  CFRelease(props);
  io_iterator_t it = 0;
  if (IOServiceGetMatchingServices(MACH_PORT_NULL, match, &it) != kIOReturnSuccess) { puts("{\"ok\":false}"); return 1; }
  io_service_t s;
  UInt8 l[512];
  while ((s = IOIteratorNext(it))) {
    int ok = internal(s) && readLog(s, l);
    IOObjectRelease(s);
    if (!ok) continue;
    printf("{\"ok\":true,\"warning\":%u,\"kelvin\":%u,\"spare\":%u,\"spareLimit\":%u,\"usedPct\":%u,"
           "\"unitsRead\":%.0f,\"unitsWritten\":%.0f,\"powerCycles\":%.0f,\"powerOnHours\":%.0f,"
           "\"unsafeShutdowns\":%.0f,\"mediaErrors\":%.0f}\n",
           l[0], l[1] | l[2] << 8, l[3], l[4], l[5],
           counter(l + 32), counter(l + 48), counter(l + 112), counter(l + 128), counter(l + 144), counter(l + 160));
    IOObjectRelease(it);
    return 0;
  }
  IOObjectRelease(it);
  puts("{\"ok\":false}");
  return 1;
}
