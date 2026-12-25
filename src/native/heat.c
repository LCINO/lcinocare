// LcinoCare — reads how warm the chip is, how fast the fans turn, how much
// power the Mac uses and whether macOS is slowing it down, and prints it as
// JSON. It only reads and needs no admin rights. Built by build-native.js.

#include <IOKit/IOKitLib.h>
#include <CoreFoundation/CoreFoundation.h>
#include <notify.h>
#include <stdio.h>
#include <string.h>

// ── temperature sensors (Apple chips) ──
// Part of IOKit, but Apple ships no header for them.
typedef struct __IOHIDEventSystemClient *HIDClient;
typedef struct __IOHIDServiceClient *HIDService;
typedef struct __IOHIDEvent *HIDEvent;
extern HIDClient IOHIDEventSystemClientCreate(CFAllocatorRef);
extern int IOHIDEventSystemClientSetMatching(HIDClient, CFDictionaryRef);
extern CFArrayRef IOHIDEventSystemClientCopyServices(HIDClient);
extern HIDEvent IOHIDServiceClientCopyEvent(HIDService, int64_t type, int32_t options, int64_t time);
extern CFTypeRef IOHIDServiceClientCopyProperty(HIDService, CFStringRef);
extern double IOHIDEventGetFloatValue(HIDEvent, int32_t field);
#define TEMPERATURE 15

// The hottest spot on the chip, or 0 when there is no such sensor.
static double chipTemperature(void) {
  int page = 0xff00, usage = 5;
  CFNumberRef p = CFNumberCreate(NULL, kCFNumberIntType, &page), u = CFNumberCreate(NULL, kCFNumberIntType, &usage);
  const void *keys[] = { CFSTR("PrimaryUsagePage"), CFSTR("PrimaryUsage") }, *values[] = { p, u };
  CFDictionaryRef match = CFDictionaryCreate(NULL, keys, values, 2, &kCFTypeDictionaryKeyCallBacks, &kCFTypeDictionaryValueCallBacks);
  double hottest = 0;
  HIDClient client = IOHIDEventSystemClientCreate(NULL);
  CFArrayRef list = NULL;
  if (client) {
    IOHIDEventSystemClientSetMatching(client, match);
    list = IOHIDEventSystemClientCopyServices(client);
  }
  for (CFIndex i = 0; list && i < CFArrayGetCount(list); i++) {
    HIDService s = (HIDService)CFArrayGetValueAtIndex(list, i);
    CFTypeRef name = IOHIDServiceClientCopyProperty(s, CFSTR("Product"));
    char n[128] = "";
    if (name && CFGetTypeID(name) == CFStringGetTypeID()) CFStringGetCString(name, n, sizeof n, kCFStringEncodingUTF8);
    if (name) CFRelease(name);
    // "tdie" sits on the chip; the rest is the board, the SSD or a fixed value
    if (!strstr(n, "tdie") && !strstr(n, "SOC MTR") && !strstr(n, "ACC MTR")) continue;
    HIDEvent e = IOHIDServiceClientCopyEvent(s, TEMPERATURE, 0, 0);
    if (!e) continue;
    double t = IOHIDEventGetFloatValue(e, TEMPERATURE << 16);
    if (t > hottest && t < 130) hottest = t;
    CFRelease(e);
  }
  if (list) CFRelease(list);
  if (client) CFRelease(client);
  CFRelease(match); CFRelease(p); CFRelease(u);
  return hottest;
}

// ── fans and power (the SMC) ──
typedef struct {
  UInt32 key;
  struct { UInt8 major, minor, build, reserved; UInt16 release; } version;
  struct { UInt16 version, length; UInt32 cpu, gpu, mem; } limits;
  struct { UInt32 size, type; UInt8 attributes; } info;
  UInt8 result, status, command;
  UInt32 data32;
  UInt8 bytes[32];
} SmcData;
enum { SMC_CALL = 2, SMC_READ = 5, SMC_INFO = 9 };

static io_connect_t smc;

static int ask(SmcData *in, SmcData *out) {
  size_t n = sizeof *out;
  return IOConnectCallStructMethod(smc, SMC_CALL, in, sizeof *in, out, &n) == kIOReturnSuccess && out->result == 0;
}

// -1 = this Mac has no such value
static double smcValue(const char *key) {
  SmcData in = {0}, info = {0}, out = {0};
  in.key = (UInt32)key[0] << 24 | (UInt32)key[1] << 16 | (UInt32)key[2] << 8 | (UInt32)key[3];
  in.command = SMC_INFO;
  if (!ask(&in, &info)) return -1;
  in.info.size = info.info.size;
  in.command = SMC_READ;
  if (!ask(&in, &out)) return -1;
  switch (info.info.type) {
    case 'ui8 ': return out.bytes[0];
    case 'flt ': { float f; memcpy(&f, out.bytes, 4); return f >= 0 && f < 1e6 ? f : -1; }
    case 'fpe2': return (out.bytes[0] << 8 | out.bytes[1]) / 4.0; // Intel fans
    default: return -1;
  }
}

int main(void) {
  int token = 0;
  uint64_t state = 0;
  int slowed = -1; // 0 = full speed, 1 to 4 = held back more and more
  if (notify_register_check("com.apple.system.thermalpressurelevel", &token) == NOTIFY_STATUS_OK && notify_get_state(token, &state) == NOTIFY_STATUS_OK) slowed = (int)state;

  int count = -1;
  double watts = -1;
  io_service_t s = IOServiceGetMatchingService(MACH_PORT_NULL, IOServiceMatching("AppleSMC"));
  int open = s && IOServiceOpen(s, mach_task_self(), 0, &smc) == kIOReturnSuccess;
  if (s) IOObjectRelease(s);
  if (open) { count = (int)smcValue("FNum"); watts = smcValue("PSTR"); }

  printf("{\"chip\":%.1f,\"slowed\":%d,\"watts\":%.1f,\"fanCount\":%d,\"fans\":[", chipTemperature(), slowed, watts, count);
  for (int i = 0; i < count && i < 9; i++) {
    char rpm[5], max[5];
    snprintf(rpm, sizeof rpm, "F%dAc", i);
    snprintf(max, sizeof max, "F%dMx", i);
    printf("%s{\"rpm\":%.0f,\"max\":%.0f}", i ? "," : "", smcValue(rpm), smcValue(max));
  }
  puts("]}");
  if (open) IOServiceClose(smc);
  return 0;
}
