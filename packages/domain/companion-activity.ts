import type {ActivitySnapshot,Task,Reaction} from '../contracts/companion.ts';

// Per workspace, in memory only. No prompts, paths, file names, IDs or error text.
export class CompanionActivity {
  private sequence=0;
  private active=new Map<number,Task>();
  private document:Task|null=null;
  private last:Pick<ActivitySnapshot,'reaction'|'finished'>={reaction:null,finished:null};
  private until=0;
  private clock:()=>number;
  constructor(clock=()=>performance.now()){this.clock=clock;}
  snapshot():ActivitySnapshot{
    const task=Array.from(this.active.values()).at(-1)??null;
    const recent=!task&&this.clock()<this.until;
    return {task,revision:this.sequence,reaction:recent?this.last.reaction:null,finished:recent?this.last.finished:null};
  }
  begin(kind:Task){
    const key=++this.sequence;
    if(!this.active.size)this.document=null;
    this.active.set(key,kind);
    this.until=0;
    return (result:Reaction|null=null)=>{
      if(!this.active.delete(key))return;
      this.sequence++;
      if(!result&&['pdf','word','sheet'].includes(kind))this.document=kind;
      if(!this.active.size){
        // Keep the actual parser for a fast inspection, even between two status reads.
        this.last={reaction:result,finished:kind==='search'?this.document??kind:kind};
        this.until=this.clock()+1500;
      }
    };
  }
  sync<T>(kind:Task,operation:()=>T,done:Reaction|null='complete'):T{
    const end=this.begin(kind);
    try{const result=operation();end(done);return result;}
    catch(err){end('error');throw err;}
  }
  async run<T>(kind:Task,operation:()=>Promise<T>,outcome:((value:T)=>Reaction|null)|null=null,signal?:AbortSignal):Promise<T>{
    const end=this.begin(kind);
    try{
      const result=await operation();
      end(signal?.aborted?'cancelled':outcome?.(result)??null);
      return result;
    }catch(error){
      end(signal?.aborted||error instanceof Error&&error.name==='AbortError'?'cancelled':'error');
      throw error;
    }
  }
}

