class GameAudio extends AudioWorkletProcessor {
  constructor() {
    super();
    this.queue=[];
    this.offset=0;
    this.buffered=0;
    this.playing=false;
    this.waiting=0;
    this.prefill=Math.ceil(sampleRate*.02);
    this.limit=Math.ceil(sampleRate*.1);
    this.port.onmessage=({data})=>{
      const chunk=new Int16Array(data);
      const frames=chunk.length/2;
      if(!frames || !Number.isInteger(frames))return;
      this.queue.push(chunk);
      this.buffered+=frames;
      this.consume(Math.max(0,this.buffered-this.limit));
    };
  }
  consume(frames,left,right) {
    let index=0;
    while(index<frames && this.queue.length){
      const chunk=this.queue[0];
      const count=Math.min(frames-index,(chunk.length-this.offset)/2);
      if(left){
        for(let i=0;i<count;i++){
          left[index+i]=chunk[this.offset+i*2]/32768;
          right[index+i]=chunk[this.offset+i*2+1]/32768;
        }
      }
      index+=count;
      this.offset+=count*2;
      this.buffered-=count;
      if(this.offset===chunk.length){this.queue.shift();this.offset=0;}
    }
  }
  process(inputs,outputs) {
    const [left,right]=outputs[0];
    if(!this.playing && this.buffered<this.prefill){
      if(!this.buffered)return true;
      this.waiting+=left.length;
      if(this.waiting<this.prefill)return true;
    }
    this.waiting=0;
    this.playing=true;
    this.consume(left.length,left,right);
    if(!this.buffered)this.playing=false;
    return true;
  }
}
registerProcessor('game-audio',GameAudio);
