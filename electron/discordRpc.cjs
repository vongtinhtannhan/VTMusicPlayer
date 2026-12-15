const net = require('node:net');

class DiscordRPC {
  constructor(clientId = '1210000000000000000') {
    this.clientId = clientId;
    this.socket = null;
    this.isConnected = false;
    this.currentActivity = null;
    this.reconnectTimer = null;
  }

  connect() {
    if (this.socket) {
      try {
        this.socket.destroy();
      } catch {}
      this.socket = null;
    }

    const pipeName = process.platform === 'win32' ? '\\\\?\\pipe\\discord-ipc-0' : '/tmp/discord-ipc-0';

    try {
      this.socket = net.connect(pipeName);

      this.socket.on('connect', () => {
        this.isConnected = true;
        // Opcode 0 = Handshake
        this.sendPacket(0, { v: 1, client_id: this.clientId });

        if (this.currentActivity) {
          this.setActivity(this.currentActivity);
        }
      });

      this.socket.on('data', (_data) => {
        // Read response frames from Discord
      });

      this.socket.on('error', () => {
        this.isConnected = false;
        this.scheduleReconnect();
      });

      this.socket.on('close', () => {
        this.isConnected = false;
        this.scheduleReconnect();
      });
    } catch {
      this.isConnected = false;
      this.scheduleReconnect();
    }
  }

  scheduleReconnect() {
    if (this.reconnectTimer) return;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, 15000);
  }

  sendPacket(op, payload) {
    if (!this.socket || !this.isConnected) return;
    try {
      const json = JSON.stringify(payload);
      const len = Buffer.byteLength(json);
      const packet = Buffer.alloc(8 + len);
      packet.writeInt32LE(op, 0);
      packet.writeInt32LE(len, 4);
      packet.write(json, 8);
      this.socket.write(packet);
    } catch {}
  }

  setActivity(data) {
    this.currentActivity = data;
    if (!this.isConnected) return;

    if (!data || !data.title) {
      this.clearActivity();
      return;
    }

    const now = Math.floor(Date.now() / 1000);
    const startTimestamp = data.isPlaying ? now - Math.floor(data.position || 0) : undefined;
    const endTimestamp =
      data.isPlaying && data.duration && data.duration > 0
        ? startTimestamp + Math.floor(data.duration)
        : undefined;

    const activity = {
      cmd: 'SET_ACTIVITY',
      args: {
        pid: process.pid,
        activity: {
          details: data.title.substring(0, 128),
          state: data.artist ? `bởi ${data.artist}`.substring(0, 128) : 'VT Music Player Pro',
          timestamps:
            startTimestamp && endTimestamp
              ? { start: startTimestamp, end: endTimestamp }
              : startTimestamp
              ? { start: startTimestamp }
              : undefined,
          assets: {
            large_image: 'vt_logo',
            large_text: 'VT Music Player Pro',
            small_image: data.isPlaying ? 'play' : 'pause',
            small_text: data.isPlaying ? 'Đang phát' : 'Đang tạm dừng',
          },
        },
      },
      nonce: Math.random().toString(36).substring(2, 10),
    };

    // Opcode 1 = Frame
    this.sendPacket(1, activity);
  }

  clearActivity() {
    if (!this.isConnected) return;
    const payload = {
      cmd: 'SET_ACTIVITY',
      args: {
        pid: process.pid,
        activity: null,
      },
      nonce: Math.random().toString(36).substring(2, 10),
    };
    this.sendPacket(1, payload);
  }
}

module.exports = { DiscordRPC };
