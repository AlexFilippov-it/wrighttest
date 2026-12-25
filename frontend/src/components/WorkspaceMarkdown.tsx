import React, {type ReactNode} from 'react';

// Small safe Markdown subset for model replies. React renders all literals as
// text; raw HTML, embedded content and executable URLs are never interpreted.
function inline(s:string):ReactNode[]{
 const parts=s.split(/(`[^`\n]+`|\*\*[^*\n]+\*\*|__[^_\n]+__|\*[^*\n]+\*|\[[^\]\n]+\]\(https?:\/\/[^\s)]+\))/g);
 return parts.map((part,i)=>{
  if(part.startsWith('`')&&part.endsWith('`')&&part.length>1)return <code key={i}>{part.slice(1,-1)}</code>;
  if((part.startsWith('**')&&part.endsWith('**')||part.startsWith('__')&&part.endsWith('__'))&&part.length>4)return <strong key={i}>{part.slice(2,-2)}</strong>;
  if(part.startsWith('*')&&part.endsWith('*')&&part.length>2)return <em key={i}>{part.slice(1,-1)}</em>;
  const link=/^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/.exec(part);
  if(link){try{const u=new URL(link[2]);if(!u.username&&!u.password)return <a key={i} href={u.href} target="_blank" rel="noopener noreferrer nofollow">{link[1]}</a>;}catch{}}
  return part;
 });
}
export default function WorkspaceMarkdown({text}:{text:string}){
 const lines=text.split(/\r?\n/);const blocks:ReactNode[]=[];
 for(let i=0;i<lines.length;i++){
  const line=lines[i];if(!line.trim())continue;
  if(/^\s*```/.test(line)){const code:string[]=[];while(i+1<lines.length&&!/^\s*```/.test(lines[i+1]))code.push(lines[++i]);if(i+1<lines.length)i++;blocks.push(<pre key={i} style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}><code>{code.join('\n')}</code></pre>);continue;}
  const heading=/^#{1,6}\s+(.+)$/.exec(line);if(heading){blocks.push(<div key={i} style={{fontWeight:650,marginTop:4}}>{inline(heading[1])}</div>);continue;}
  const item=/^\s*([-*+]|\d+\.)\s+(.+)$/.exec(line);
  if(item){const ordered=/\d/.test(item[1]);const list=[item[2]];while(i+1<lines.length){const next=/^\s*([-*+]|\d+\.)\s+(.+)$/.exec(lines[i+1]);if(!next||/\d/.test(next[1])!==ordered)break;i++;list.push(next[2]);}const children=list.map((v,j)=><li key={j}>{inline(v)}</li>);blocks.push(ordered?<ol key={i} style={{margin:0,paddingInlineStart:20}}>{children}</ol>:<ul key={i} style={{margin:0,paddingInlineStart:20}}>{children}</ul>);continue;}
  blocks.push(<div key={i} style={{whiteSpace:'pre-wrap'}}>{inline(line)}</div>);
 }
 return <div className="wt-workspace-markdown" style={{minWidth:0,overflowWrap:'anywhere',display:'flex',flexDirection:'column',gap:4}}>{blocks}</div>;
}
