import type { ReactNode } from 'react';
export function Screen({title,description,children}: {title:string;description:string;children:ReactNode}){
  return <section><div className="pageHeading"><p className="eyebrow">LOGOS / WORKSPACE</p><h1>{title}</h1><p className="muted">{description}</p></div>{children}</section>;
}
export function Panel({title,children,subtitle}: {title:string;subtitle?:string;children:ReactNode}){
  return <section className="panel"><header className="panelHead"><h2>{title}</h2>{subtitle&&<span className="micro">{subtitle}</span>}</header>{children}</section>;
}
export function Placeholder({children}: {children:ReactNode}) {return <p className="placeholder">{children}</p>}
