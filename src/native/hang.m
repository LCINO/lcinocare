// LcinoCare — lists the open apps macOS calls "not responding", the same mark
// the Force Quit window shows. macOS sets it when a click or a key has waited
// for the app for about 15 seconds. Needs no permission and touches no app.
//
// Prints "ok", then one line per app: pid, bundle id, name, path (tabs between).
// Prints nothing when this macOS does not tell.

#import <AppKit/AppKit.h>
#import <ApplicationServices/ApplicationServices.h>
#import <dlfcn.h>
#include <unistd.h>

#pragma clang diagnostic ignored "-Wdeprecated-declarations"

static const char *field(NSString *s) {
  return [[(s ?: @"") componentsSeparatedByCharactersInSet:NSCharacterSet.controlCharacterSet] componentsJoinedByString:@" "].UTF8String;
}

int main(void) {
  @autoreleasepool {
    int (*connection)(void) = dlsym(RTLD_DEFAULT, "CGSMainConnectionID");
    bool (*stuck)(int, ProcessSerialNumber *) = dlsym(RTLD_DEFAULT, "CGSEventIsAppUnresponsive");
    if (!connection || !stuck || !connection()) return 1;
    puts("ok");
    for (NSRunningApplication *app in NSWorkspace.sharedWorkspace.runningApplications) {
      ProcessSerialNumber psn;
      // Helpers without a face are nothing the user could be waiting for.
      if (app.activationPolicy == NSApplicationActivationPolicyProhibited || app.processIdentifier == getppid()) continue;
      if (app.processIdentifier <= 0 || GetProcessForPID(app.processIdentifier, &psn) != noErr || !stuck(connection(), &psn)) continue;
      printf("%d\t%s\t%s\t%s\n", app.processIdentifier, field(app.bundleIdentifier), field(app.localizedName), field(app.bundleURL.path));
    }
  }
  return 0;
}
