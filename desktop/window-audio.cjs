const {win32}=require('node:path');

const windowsLookup=String.raw`
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
Add-Type -Name WindowOwner -Namespace Lightone -MemberDefinition @"
[System.Runtime.InteropServices.DllImport("user32.dll")]
public static extern uint GetWindowThreadProcessId(System.IntPtr window, out uint processId);
[System.Runtime.InteropServices.DllImport("kernel32.dll")]
public static extern System.IntPtr OpenProcess(uint access, bool inheritHandle, uint processId);
[System.Runtime.InteropServices.DllImport("kernel32.dll", CharSet=System.Runtime.InteropServices.CharSet.Unicode)]
public static extern bool QueryFullProcessImageName(System.IntPtr process, uint flags, System.Text.StringBuilder name, ref uint size);
[System.Runtime.InteropServices.DllImport("kernel32.dll")]
public static extern bool CloseHandle(System.IntPtr handle);
"@
$results=foreach($source in (ConvertFrom-Json $env:LIGHTONE_WINDOW_HANDLES)){
  [uint32]$ownerId=0
  $handle=[IntPtr]([int64]$source.handle)
  $thread=[Lightone.WindowOwner]::GetWindowThreadProcessId($handle,[ref]$ownerId)
  if(!$thread -or !$ownerId){continue}
  $process=[Lightone.WindowOwner]::OpenProcess(0x1000,$false,$ownerId)
  $image=$null
  if($process -ne [IntPtr]::Zero){
    try{
      [uint32]$size=32768
      $buffer=[Text.StringBuilder]::new([int]$size)
      if([Lightone.WindowOwner]::QueryFullProcessImageName($process,0,$buffer,[ref]$size)){
        $image=$buffer.ToString()
      }
    }finally{[void][Lightone.WindowOwner]::CloseHandle($process)}
  }
  [pscustomobject]@{Source=$source.id;Id=$ownerId;Path=$image}
}
ConvertTo-Json -Compress -InputObject @($results)
`;

async function findWindowsProcesses(sourceIds,run){
  const sources=[];
  for(const id of sourceIds){
    const match=/^window:([1-9]\d{0,18}):\d+$/.exec(id);
    if(match)sources.push({id,handle:match[1]});
  }
  if(!sources.length)return new Map();
  const encoded=Buffer.from(windowsLookup,'utf16le').toString('base64');
  const {stdout}=await run('powershell.exe',['-NoProfile','-NonInteractive','-EncodedCommand',encoded],{
    env:{...process.env,LIGHTONE_WINDOW_HANDLES:JSON.stringify(sources)},windowsHide:true,timeout:7000
  });
  return new Map(JSON.parse(stdout).filter(Boolean).map(owner=>[owner.Source,{id:owner.Id,path:owner.Path}]));
}

async function findWindowProcess(sourceId,run){
  // DesktopCapturer serializes the HWND or X11 window ID in this position.
  const match=/^window:([1-9]\d{0,18}):\d+$/.exec(sourceId);
  if(!match)return null;
  const handle=match[1];
  if(process.platform==='win32'){
    return (await findWindowsProcesses([sourceId],run)).get(sourceId) || null;
  }
  // Wayland's portal does not provide a process ID, and an XWayland ID is
  // not interchangeable with a PipeWire capture source.
  if(process.platform==='linux' && process.env.DISPLAY && !process.env.WAYLAND_DISPLAY){
    const {stdout}=await run('xprop',['-id',handle,'_NET_WM_PID'],{timeout:2000});
    const pid=/^_NET_WM_PID\(CARDINAL\)\s*=\s*([1-9]\d*)\s*$/m.exec(stdout);
    if(pid)return {id:Number(pid[1])};
  }
  return null;
}

function leagueWindow(owner){
  if(!Number.isSafeInteger(owner?.id) || owner.id<=0 || !owner.path || !win32.isAbsolute(owner.path))return null;
  const executable=win32.normalize(owner.path).toLowerCase();
  const program=win32.basename(executable), folder=win32.dirname(executable);
  if(program==='league of legends.exe' && win32.basename(folder)==='game'){
    return {root:win32.dirname(folder),role:'game'};
  }
  if(program==='leagueclientux.exe' || program==='leagueclient.exe')return {root:folder,role:'client'};
  return null;
}

async function listAudioProcesses(run){
  // The Riot service has no shareable window. Use the process tree to match
  // it to the selected LoL installation when multiple copies are running.
  const command=String.raw`
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Runtime.InteropServices;

namespace Lightone {
    public static class ProcessTree {
        [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)]
        private struct ProcessEntry {
            public uint Size, Usage, Id;
            public UIntPtr Heap;
            public uint Module, Threads, Parent;
            public int Priority;
            public uint Flags;
            [MarshalAs(UnmanagedType.ByValTStr, SizeConst=260)] public string Exe;
        }

        [DllImport("kernel32.dll", SetLastError=true)]
        private static extern IntPtr CreateToolhelp32Snapshot(uint flags, uint processId);
        [DllImport("kernel32.dll", CharSet=CharSet.Unicode)]
        private static extern bool Process32First(IntPtr snapshot, ref ProcessEntry entry);
        [DllImport("kernel32.dll", CharSet=CharSet.Unicode)]
        private static extern bool Process32Next(IntPtr snapshot, ref ProcessEntry entry);
        [DllImport("kernel32.dll")]
        private static extern bool CloseHandle(IntPtr handle);

        public static Dictionary<int,int> Parents() {
            var parents = new Dictionary<int,int>();
            var snapshot = CreateToolhelp32Snapshot(2, 0);
            if (snapshot == new IntPtr(-1)) throw new Win32Exception();
            try {
                var entry = new ProcessEntry { Size = (uint)Marshal.SizeOf(typeof(ProcessEntry)) };
                if (Process32First(snapshot, ref entry)) {
                    do { parents[(int)entry.Id] = (int)entry.Parent; }
                    while (Process32Next(snapshot, ref entry));
                }
                return parents;
            } finally { CloseHandle(snapshot); }
        }
    }
}
"@
$session=[Diagnostics.Process]::GetCurrentProcess().SessionId
$parents=[Lightone.ProcessTree]::Parents()
$results=foreach($process in (Get-Process | Where-Object SessionId -eq $session)){
  $created=$null
  try{$created=$process.StartTime.ToUniversalTime().Ticks.ToString()}catch{}
  $path=$null
  if($process.ProcessName -in 'RiotClientServices','LeagueClientUx','LeagueClient','League of Legends'){
    $path=$process.Path
  }
  [pscustomobject]@{
    id=$process.Id
    parent=$parents[$process.Id]
    path=$path
    created=$created
  }
}
ConvertTo-Json -Compress -InputObject @($results)
`;
  const encoded=Buffer.from(command,'utf16le').toString('base64');
  const {stdout}=await run('powershell.exe',['-NoProfile','-NonInteractive','-EncodedCommand',encoded],{
    windowsHide:true,timeout:7000,maxBuffer:2*1024*1024
  });
  return new Map(JSON.parse(stdout).filter(Boolean).map(owner=>[owner.id,owner]));
}

function processContains(all,ancestor,child){
  const visited=new Set();
  while(child && !visited.has(child.id)){
    if(child.id===ancestor)return true;
    visited.add(child.id);
    const parent=all.get(child.parent);
    // A PID may have been reused after its original process exited.
    if(!parent || !parent.created || !child.created || parent.created>child.created)return false;
    child=parent;
  }
  return false;
}

function leagueAudioSources(target,all){
  const windowProcess=all.get(target.activePid);
  const differentWindow=windowProcess?.path && leagueWindow(windowProcess)?.root!==target.root;
  const windowPid=target.waiting || differentWindow?null:target.activePid;
  const candidates=[...all.values()].filter(owner=>{
    if(!owner.path || !win32.isAbsolute(owner.path))return false;
    const executable=win32.normalize(owner.path).toLowerCase();
    return win32.basename(executable)==='riotclientservices.exe' &&
      win32.basename(win32.dirname(executable))==='riot client';
  });
  const nearby=candidates.filter(owner=>win32.dirname(win32.dirname(win32.normalize(owner.path).toLowerCase()))===win32.dirname(target.root));
  const related=differentWindow?null:candidates.find(owner=>processContains(all,owner.id,windowProcess));
  const voice=related || (nearby.length===1?nearby[0]:null) || (candidates.length===1?candidates[0]:null);
  // Ancestry can identify the Riot Client but cannot tell us which audio a
  // capture delivers. Keep the window capture even if the Riot PID is related.
  return {windowPid,voicePid:voice?.id || null};
}

function chooseLeagueWindow(target,sources,owners){
  const windows=[];
  for(const source of sources){
    const owner=owners.get(source.id);
    const identity=leagueWindow(owner);
    if(identity?.root===target.root)windows.push({source,owner,identity});
  }
  const current=windows.find(candidate=>candidate.source.id===target.activeId && candidate.owner.id===target.activePid);
  const games=windows.filter(candidate=>candidate.identity.role==='game');
  const clients=windows.filter(candidate=>candidate.identity.role==='client');
  function uniqueWindow(candidates){
    if(candidates.length===1)return candidates[0];
    const titled=candidates.filter(candidate=>/^league of legends\b/i.test(candidate.source.name.trim()));
    return titled.length===1?titled[0]:null;
  }
  const preferred=uniqueWindow(games) || (games.length?current:uniqueWindow(clients)) || current;
  return {current,preferred};
}

const windowsEnumeration=String.raw`
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

public static class LightoneWindowList {
  public sealed class Source { public string Id; public string Name; }

  private delegate bool EnumProc(IntPtr window, IntPtr state);
  [DllImport("user32.dll")] private static extern bool EnumWindows(EnumProc callback, IntPtr state);
  [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr window);
  [DllImport("user32.dll")] private static extern IntPtr GetShellWindow();
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] private static extern int GetWindowText(IntPtr window, StringBuilder title, int capacity);
  [DllImport("user32.dll")] private static extern bool GetWindowDisplayAffinity(IntPtr window, out uint affinity);
  [DllImport("dwmapi.dll")] private static extern int DwmGetWindowAttribute(IntPtr window, int attribute, out int value, int bytes);

  public static Source[] GetWindows() {
    var sources = new List<Source>();
    var shell = GetShellWindow();
    EnumWindows((window, state) => {
      if (window == shell || !IsWindowVisible(window)) return true;
      int cloaked;
      if (DwmGetWindowAttribute(window, 14, out cloaked, sizeof(int)) == 0 && cloaked != 0) return true;
      uint affinity;
      if (GetWindowDisplayAffinity(window, out affinity) && affinity != 0) return true;
      var title = new StringBuilder(1024);
      if (GetWindowText(window, title, title.Capacity) > 0 && !string.IsNullOrWhiteSpace(title.ToString()))
        sources.Add(new Source { Id = "window:" + window.ToInt64() + ":0", Name = title.ToString() });
      return true;
    }, IntPtr.Zero);
    return sources.ToArray();
  }
}
"@
ConvertTo-Json -Compress -InputObject @([LightoneWindowList]::GetWindows())
`;

async function listWindows(run){
  const encoded=Buffer.from(windowsEnumeration,'utf16le').toString('base64');
  const {stdout}=await run('powershell.exe',['-NoProfile','-NonInteractive','-EncodedCommand',encoded],{
    windowsHide:true,timeout:7000
  });
  return JSON.parse(stdout).map(({Id,Name})=>({id:Id,name:Name}));
}
function mergeWindowSources(electron,system){
  const sources=[...electron];
  const handles=new Set(electron.map(source=>source.id.split(':')[1]));
  for(const source of system){
    const handle=source.id.split(':')[1];
    if(handles.has(handle))continue;
    sources.push(source);
    handles.add(handle);
  }
  return sources;
}

module.exports={findWindowProcess,findWindowsProcesses,listAudioProcesses,leagueAudioSources,listWindows,mergeWindowSources,leagueWindow,chooseLeagueWindow};
