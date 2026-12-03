class GameAudio extends AudioWorkletProcessor {
  constructor() {
    super();
    this.queue=[]; this.offset=0;
    this.port.onmessage=({data})=>{
      if(this.queue.length>=16){this.queue.shift();this.offset=0;}
      this.queue.push(new Int16Array(data));
    };
  }
  process(inputs,outputs) {
    const [left,right]=outputs[0];
    for(let i=0;i<left.length && this.queue.length;i++){
      const chunk=this.queue[0];
      left[i]=chunk[this.offset++]/32768;
      right[i]=chunk[this.offset++]/32768;
      if(this.offset>=chunk.length){this.queue.shift();this.offset=0;}
    }
    return true;
  }
}
registerProcessor('game-audio',GameAudio);