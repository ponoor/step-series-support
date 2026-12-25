"""Refuses an upload without an explicit port.

The STEP800 has the same USB VID/PID as the Mechaduino, so PlatformIO's automatic port
detection could overwrite the firmware of the STEP800."""

import sys

Import("env")  # noqa: F821 (provided by PlatformIO)

if "upload" in COMMAND_LINE_TARGETS and not env.subst("$UPLOAD_PORT"):  # noqa: F821
    sys.stderr.write("Give the port of the Mechaduino: pio run -t upload --upload-port /dev/cu.usbmodemXXXX\n")
    env.Exit(1)  # noqa: F821
