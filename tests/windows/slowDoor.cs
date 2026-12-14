using System;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Threading;

// Network distance on one PC (loopbackSshd.ts): a loopback door whose TCP
// handshake completes only after a set delay (SO_CONDITIONAL_ACCEPT holds the
// SYN until WSAAccept's condition answers), then a plain relay to the SSH
// server behind it. Data passes with no added delay.
public static class SlowDoor
{
    [UnmanagedFunctionPointer(CallingConvention.StdCall)]
    public delegate int ConditionProc(IntPtr callerId, IntPtr callerData, IntPtr sqos, IntPtr gqos,
        IntPtr calleeId, IntPtr calleeData, IntPtr g, IntPtr callbackData);

    [DllImport("ws2_32.dll", SetLastError = true)]
    private static extern IntPtr WSAAccept(IntPtr s, IntPtr addr, IntPtr addrlen, ConditionProc condition, IntPtr callbackData);
    [DllImport("ws2_32.dll", SetLastError = true)]
    private static extern int recv(IntPtr s, byte[] buf, int len, int flags);
    [DllImport("ws2_32.dll", SetLastError = true)]
    private static extern int send(IntPtr s, byte[] buf, int len, int flags);
    [DllImport("ws2_32.dll", SetLastError = true)]
    private static extern int shutdown(IntPtr s, int how);
    [DllImport("ws2_32.dll", SetLastError = true)]
    private static extern int closesocket(IntPtr s);

    private const int SO_CONDITIONAL_ACCEPT = 0x3002;
    private static int delayMs;
    private static ConditionProc decide;
    private static string logPath;
    private static readonly object logLock = new object();

    private static void Log(string what)
    {
        lock (logLock)
        {
            File.AppendAllText(logPath, DateTime.UtcNow.ToString("o") + " " + what + "\n");
        }
    }

    private static int Decide(IntPtr a, IntPtr b, IntPtr c, IntPtr d, IntPtr e, IntPtr f, IntPtr g, IntPtr h)
    {
        Log("syn held");
        if (delayMs > 0) Thread.Sleep(delayMs);
        Log("syn accepted");
        return 0; // CF_ACCEPT
    }

    public static void Run(int listenPort, int targetPort, int delay, string readyFile, string log)
    {
        delayMs = delay;
        logPath = log;
        decide = new ConditionProc(Decide);
        Socket listener = new Socket(AddressFamily.InterNetwork, SocketType.Stream, ProtocolType.Tcp);
        if (delay > 0)
            listener.SetSocketOption(SocketOptionLevel.Socket, (SocketOptionName)SO_CONDITIONAL_ACCEPT, true);
        listener.Bind(new IPEndPoint(IPAddress.Loopback, listenPort));
        listener.Listen(64);
        Log("listening on " + listenPort + " to " + targetPort + " after " + delay + " ms");
        File.WriteAllText(readyFile, "ready");
        while (true)
        {
            IntPtr client = WSAAccept(listener.Handle, IntPtr.Zero, IntPtr.Zero, decide, IntPtr.Zero);
            if (client == new IntPtr(-1))
            {
                Log("accept failed " + Marshal.GetLastWin32Error());
                Thread.Sleep(20);
                continue;
            }
            Socket target = new Socket(AddressFamily.InterNetwork, SocketType.Stream, ProtocolType.Tcp);
            target.NoDelay = true;
            try
            {
                target.Connect(new IPEndPoint(IPAddress.Loopback, targetPort));
            }
            catch (Exception ex)
            {
                Log("target refused " + ex.Message);
                closesocket(client);
                continue;
            }
            new Pipe(client, target).Start();
        }
    }

    private sealed class Pipe
    {
        private readonly IntPtr client;
        private readonly Socket target;
        private int open = 2;

        public Pipe(IntPtr client, Socket target)
        {
            this.client = client;
            this.target = target;
        }

        public void Start()
        {
            Thread up = new Thread(Up);
            up.IsBackground = true;
            up.Start();
            Thread down = new Thread(Down);
            down.IsBackground = true;
            down.Start();
        }

        private void Up()
        {
            byte[] buf = new byte[65536];
            try
            {
                while (true)
                {
                    int n = recv(client, buf, buf.Length, 0);
                    if (n <= 0) break;
                    target.Send(buf, 0, n, SocketFlags.None);
                }
            }
            catch (Exception) { }
            try { target.Shutdown(SocketShutdown.Send); } catch (Exception) { }
            Done();
        }

        private void Down()
        {
            byte[] buf = new byte[65536];
            try
            {
                while (true)
                {
                    int n = target.Receive(buf);
                    if (n <= 0) break;
                    int off = 0;
                    while (off < n)
                    {
                        byte[] part = buf;
                        if (off > 0)
                        {
                            part = new byte[n - off];
                            Buffer.BlockCopy(buf, off, part, 0, n - off);
                        }
                        int sent = send(client, part, n - off, 0);
                        if (sent <= 0) throw new IOException("send failed");
                        off += sent;
                    }
                }
            }
            catch (Exception) { }
            shutdown(client, 1);
            Done();
        }

        private void Done()
        {
            if (Interlocked.Decrement(ref open) != 0) return;
            closesocket(client);
            try { target.Close(); } catch (Exception) { }
        }
    }
}
