using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
using System.Web.Script.Serialization;

[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
class DeviceEnumerator { }

[ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IDeviceEnumerator {
    void EnumAudioEndpoints(int flow, uint state, out IDeviceCollection collection);
    void GetDefaultAudioEndpoint(int flow, int role, out IDevice device);
    void GetDevice([MarshalAs(UnmanagedType.LPWStr)] string id, out IDevice device);
    void RegisterEndpointNotificationCallback(INotificationClient client);
    void UnregisterEndpointNotificationCallback(INotificationClient client);
}

[ComImport, Guid("7991EEC9-7E89-4D85-8390-6C703CEC60C0"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface INotificationClient {
    void OnDeviceStateChanged([MarshalAs(UnmanagedType.LPWStr)] string id, uint state);
    void OnDeviceAdded([MarshalAs(UnmanagedType.LPWStr)] string id);
    void OnDeviceRemoved([MarshalAs(UnmanagedType.LPWStr)] string id);
    void OnDefaultDeviceChanged(int flow, int role, [MarshalAs(UnmanagedType.LPWStr)] string id);
    void OnPropertyValueChanged([MarshalAs(UnmanagedType.LPWStr)] string id, PropertyKey key);
}

// Tells the host (one JSON line) that the endpoint list, default device or a device's format changed.
[ClassInterface(ClassInterfaceType.None)]
class NotificationClient : INotificationClient {
    public Action<string> Changed;
    void Notify(string id) { if (Changed != null) Changed(id); }
    public void OnDeviceStateChanged(string id, uint state) { Notify(id); }
    public void OnDeviceAdded(string id) { Notify(id); }
    public void OnDeviceRemoved(string id) { Notify(id); }
    public void OnDefaultDeviceChanged(int flow, int role, string id) { Notify(null); }
    public void OnPropertyValueChanged(string id, PropertyKey key) { Notify(id); }
}

[ComImport, Guid("0BD7A1BE-7A1A-44DB-8397-CC5392387B5E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IDeviceCollection {
    void GetCount(out uint count);
    void Item(uint index, out IDevice device);
}

[ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IDevice {
    void Activate(ref Guid iid, uint context, IntPtr activation, [MarshalAs(UnmanagedType.IUnknown)] out object result);
    void OpenPropertyStore(uint mode, out IPropertyStore properties);
    void GetId([MarshalAs(UnmanagedType.LPWStr)] out string id);
}

[StructLayout(LayoutKind.Sequential)]
struct PropertyKey {
    public Guid Format;
    public uint Id;
    public PropertyKey(string format, uint id) { Format = new Guid(format); Id = id; }
}

[StructLayout(LayoutKind.Sequential)]
struct PropertyValue {
    public ushort Type, Reserved1, Reserved2, Reserved3;
    public IntPtr Value, Padding;
}

[ComImport, Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IPropertyStore {
    void GetCount(out uint count);
    void GetAt(uint index, out PropertyKey key);
    void GetValue(ref PropertyKey key, out PropertyValue value);
}

[ComImport, Guid("1CB9AD4C-DBFA-4c32-B178-C2F568A703B2"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioClient {
    void Initialize(int mode, uint flags, long duration, long period, IntPtr format, IntPtr sessionGuid);
    void GetBufferSize(out uint frames);
    void GetStreamLatency(out long latency);
    void GetCurrentPadding(out uint frames);
    [PreserveSig] int IsFormatSupported(int mode, IntPtr format, out IntPtr closest);
    void GetMixFormat(out IntPtr format);
}

[ComImport, Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface ISessionManager {
    void GetAudioSessionControl(IntPtr session, uint flags, out IntPtr control);
    void GetSimpleAudioVolume(IntPtr session, uint flags, out IntPtr volume);
    void GetSessionEnumerator(out ISessionEnumerator sessions);
}

[ComImport, Guid("E2F5BB11-0570-40CA-ACDD-3AA01277DEE8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface ISessionEnumerator {
    void GetCount(out int count);
    void GetSession(int index, [MarshalAs(UnmanagedType.IUnknown)] out object session);
}

[ComImport, Guid("BFB7FF88-7239-4FC9-8FA2-07C950BE9C6D"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface ISessionControl {
    void GetState(out int state);
    void GetDisplayName([MarshalAs(UnmanagedType.LPWStr)] out string name);
    void SetDisplayName([MarshalAs(UnmanagedType.LPWStr)] string name, IntPtr context);
    void GetIconPath([MarshalAs(UnmanagedType.LPWStr)] out string path);
    void SetIconPath([MarshalAs(UnmanagedType.LPWStr)] string path, IntPtr context);
    void GetGroupingParam(out Guid group);
    void SetGroupingParam(ref Guid group, IntPtr context);
    void RegisterAudioSessionNotification(IntPtr notification);
    void UnregisterAudioSessionNotification(IntPtr notification);
    void GetSessionIdentifier([MarshalAs(UnmanagedType.LPWStr)] out string id);
    void GetSessionInstanceIdentifier([MarshalAs(UnmanagedType.LPWStr)] out string id);
    [PreserveSig] int GetProcessId(out uint processId);
}

class AudioEndpoints {
    [DllImport("ole32.dll", ExactSpelling = true)]
    static extern int PropVariantClear(ref PropertyValue value);
    [DllImport("cfgmgr32.dll", ExactSpelling = true, CharSet = CharSet.Unicode)]
    static extern uint CM_Locate_DevNodeW(out uint device, string instance, uint flags);
    [DllImport("cfgmgr32.dll", ExactSpelling = true)]
    static extern uint CM_Get_Parent(out uint parent, uint device, uint flags);
    [DllImport("cfgmgr32.dll", ExactSpelling = true)]
    static extern uint CM_Get_Device_IDW(uint device, IntPtr buffer, uint length, uint flags);

    static void Release(object obj) {
        if (obj != null) Marshal.ReleaseComObject(obj);
    }

    static object ReadProperty(IPropertyStore store, PropertyKey key) {
        PropertyValue value = new PropertyValue();
        try {
            store.GetValue(ref key, out value);
            if (value.Type == 31) return Marshal.PtrToStringUni(value.Value);
            if (value.Type == 19) return unchecked((uint)value.Value.ToInt64());
            return null;
        } catch (COMException) { return null; }
        finally { PropVariantClear(ref value); }
    }

    static string Connection(string instance, string enumerator, uint formFactor) {
        // The device's enumerator (HDAUDIO, USB, BTHENUM...) names the bus directly.
        if (!String.IsNullOrEmpty(enumerator)) {
            if (enumerator.StartsWith("BTH", StringComparison.OrdinalIgnoreCase)) return "bluetooth";
            if (enumerator.StartsWith("USB", StringComparison.OrdinalIgnoreCase)) return "usb";
            if (formFactor == 9) return "hdmi";
            if (formFactor == 8) return "spdif";
            if (enumerator.StartsWith("HDAUDIO", StringComparison.OrdinalIgnoreCase) ||
                enumerator.StartsWith("PCI", StringComparison.OrdinalIgnoreCase)) return "internal";
        }
        if (!String.IsNullOrEmpty(instance)) {
            uint node;
            bool found = CM_Locate_DevNodeW(out node, instance, 0) == 0;
            IntPtr buffer = Marshal.AllocHGlobal(1024);
            bool onboard = false;
            try {
                for (int depth = 0; depth < 12; depth++) {
                    if (instance.StartsWith("HDAUDIO\\", StringComparison.OrdinalIgnoreCase) ||
                        instance.StartsWith("PCI\\", StringComparison.OrdinalIgnoreCase)) onboard = true;
                    if (instance.StartsWith("BTH", StringComparison.OrdinalIgnoreCase) ||
                        instance.StartsWith("SWD\\BTH", StringComparison.OrdinalIgnoreCase)) return "bluetooth";
                    if (instance.StartsWith("USB\\", StringComparison.OrdinalIgnoreCase)) return "usb";
                    uint parent;
                    if (!found || CM_Get_Parent(out parent, node, 0) != 0 ||
                        CM_Get_Device_IDW(parent, buffer, 512, 0) != 0) break;
                    node = parent;
                    instance = Marshal.PtrToStringUni(buffer);
                }
            } finally { Marshal.FreeHGlobal(buffer); }
            if (onboard && formFactor != 9 && formFactor != 8) return "internal";
        }
        return formFactor == 9 ? "hdmi" : formFactor == 8 ? "spdif" : "unknown";
    }

    static object MixFormat(IDevice device) {
        object client = null;
        IntPtr format = IntPtr.Zero;
        try {
            Guid id = typeof(IAudioClient).GUID;
            device.Activate(ref id, 23, IntPtr.Zero, out client);
            ((IAudioClient)client).GetMixFormat(out format);
            if (format == IntPtr.Zero) return null;
            return new {
                channels = Marshal.ReadInt16(format, 2),
                sampleRate = Marshal.ReadInt32(format, 4)
            };
        } catch (COMException) { return null; }
        finally {
            Marshal.FreeCoTaskMem(format);
            Release(client);
        }
    }

    static readonly Dictionary<string, object> capabilityCache = new Dictionary<string, object>();
    static readonly object outputLock = new object();
    static readonly int[] TestRates = { 44100, 48000, 88200, 96000, 176400, 192000, 352800, 384000 };
    // { container bits, valid bits }
    static readonly int[][] TestDepths = { new[] { 16, 16 }, new[] { 24, 24 }, new[] { 32, 24 }, new[] { 32, 32 } };

    // 2-channel integer PCM WAVEFORMATEXTENSIBLE.
    static IntPtr PcmFormat(int rate, int container, int valid) {
        IntPtr format = Marshal.AllocCoTaskMem(40);
        int align = 2 * container / 8;
        Marshal.WriteInt16(format, 0, unchecked((short)0xFFFE));
        Marshal.WriteInt16(format, 2, 2);
        Marshal.WriteInt32(format, 4, rate);
        Marshal.WriteInt32(format, 8, rate * align);
        Marshal.WriteInt16(format, 12, (short)align);
        Marshal.WriteInt16(format, 14, (short)container);
        Marshal.WriteInt16(format, 16, 22);
        Marshal.WriteInt16(format, 18, (short)valid);
        Marshal.WriteInt32(format, 20, 3);
        Marshal.Copy(new Guid("00000001-0000-0010-8000-00AA00389B71").ToByteArray(), 0, IntPtr.Add(format, 24), 16);
        return format;
    }

    // Which PCM rates and bit depths the device accepts in WASAPI Exclusive. Cached per device;
    // null while another client owns the device (so the answer would be unreliable).
    static object ExclusiveCapabilities(IDevice device, string id) {
        lock (capabilityCache) {
            object cached;
            if (capabilityCache.TryGetValue(id, out cached)) return cached;
        }
        object client = null;
        try {
            Guid iid = typeof(IAudioClient).GUID;
            device.Activate(ref iid, 23, IntPtr.Zero, out client);
            var audio = (IAudioClient)client;
            var rates = new SortedSet<int>();
            var bits = new SortedSet<int>();
            foreach (int rate in TestRates) {
                foreach (int[] depth in TestDepths) {
                    IntPtr format = PcmFormat(rate, depth[0], depth[1]);
                    IntPtr closest = IntPtr.Zero;
                    try {
                        int hr = audio.IsFormatSupported(1, format, out closest);
                        if (hr == unchecked((int)0x8889000A)) return null;
                        if (hr == 0) { rates.Add(rate); bits.Add(depth[1]); }
                    } finally {
                        Marshal.FreeCoTaskMem(format);
                        if (closest != IntPtr.Zero) Marshal.FreeCoTaskMem(closest);
                    }
                }
            }
            var result = new { rates = new List<int>(rates), bits = new List<int>(bits) };
            lock (capabilityCache) capabilityCache[id] = result;
            return result;
        } catch (COMException) { return null; }
        finally { Release(client); }
    }

    static bool IsPlayingHere(IDevice device, HashSet<uint> pids) {
        if (pids.Count == 0) return false;
        object manager = null;
        ISessionEnumerator sessions = null;
        try {
            Guid id = typeof(ISessionManager).GUID;
            device.Activate(ref id, 23, IntPtr.Zero, out manager);
            ((ISessionManager)manager).GetSessionEnumerator(out sessions);
            int count;
            sessions.GetCount(out count);
            for (int i = 0; i < count; i++) {
                object session = null;
                try {
                    sessions.GetSession(i, out session);
                    ISessionControl control = session as ISessionControl;
                    if (control == null) continue;
                    uint pid;
                    int state;
                    control.GetState(out state);
                    if (state == 1 && control.GetProcessId(out pid) == 0 && pids.Contains(pid)) return true;
                } catch (COMException) { }
                finally { Release(session); }
            }
            return false;
        } catch (COMException) { return false; }
        finally {
            Release(sessions);
            Release(manager);
        }
    }

    static object Snapshot(IDeviceEnumerator enumerator, HashSet<uint> pids) {
        string defaultId = null;
        IDevice defaultDevice = null;
        try {
            enumerator.GetDefaultAudioEndpoint(0, 1, out defaultDevice);
            defaultDevice.GetId(out defaultId);
        } catch (COMException) { }
        finally { Release(defaultDevice); }

        IDeviceCollection collection = null;
        var endpoints = new List<object>();
        try {
            enumerator.EnumAudioEndpoints(0, 1, out collection);
            uint count;
            collection.GetCount(out count);
            for (uint i = 0; i < count; i++) {
                IDevice device = null;
                IPropertyStore properties = null;
                try {
                    collection.Item(i, out device);
                    string id;
                    device.GetId(out id);
                    device.OpenPropertyStore(0, out properties);
                    var name = ReadProperty(properties, new PropertyKey("A45C254E-DF1C-4EFD-8020-67D146A850E0", 14)) as string;
                    var instance = ReadProperty(properties, new PropertyKey("78C34FC8-104A-4ACA-9EA4-524D52996E57", 256)) as string;
                    var enumName = ReadProperty(properties, new PropertyKey("A45C254E-DF1C-4EFD-8020-67D146A850E0", 24)) as string;
                    var form = ReadProperty(properties, new PropertyKey("1DA5D803-D492-4EDD-8C23-E0C0FFEE7F0E", 0)) as uint?;
                    endpoints.Add(new {
                        id, name, connection = Connection(instance, enumName, form ?? UInt32.MaxValue),
                        mix = MixFormat(device), playing = IsPlayingHere(device, pids),
                        exclusive = ExclusiveCapabilities(device, id)
                    });
                } catch (COMException) { }
                finally {
                    Release(properties);
                    Release(device);
                }
            }
        } finally { Release(collection); }
        return new { defaultId, endpoints };
    }

    [MTAThread]
    static void Main() {
        Console.OutputEncoding = new UTF8Encoding(false);
        var json = new JavaScriptSerializer();
        var enumerator = (IDeviceEnumerator)new DeviceEnumerator();
        var notifications = new NotificationClient();
        notifications.Changed = id => {
            if (id != null) lock (capabilityCache) capabilityCache.Remove(id);
            lock (outputLock) Console.WriteLine("{\"event\":\"changed\"}");
        };
        bool registered = false;
        try {
            try { enumerator.RegisterEndpointNotificationCallback(notifications); registered = true; }
            catch (COMException) { }
            string line;
            while ((line = Console.ReadLine()) != null) {
                string reply;
                try {
                    var pids = new HashSet<uint>(json.Deserialize<uint[]>(line));
                    reply = json.Serialize(Snapshot(enumerator, pids));
                } catch (Exception error) {
                    reply = json.Serialize(new { error = error.GetType().Name });
                }
                lock (outputLock) Console.WriteLine(reply);
            }
        } finally {
            if (registered) {
                try { enumerator.UnregisterEndpointNotificationCallback(notifications); } catch (COMException) { }
            }
            Release(enumerator);
        }
    }
}
