// ═══════════════════════════════════════════════════════════
// SETTINGS › SERVICE AREA FILES — KML upload and download (split out of settings.js)
// ═══════════════════════════════════════════════════════════
import { state, pendingWrites } from './app.js?v=20270102004109';
import { render } from './render.js?v=20270102004109';
import { sbUpdateClient, supabase, showToast, sbDeleteFile } from './api.js?v=20270102004109';
import { str } from './utils.js?v=20270102004109';
import { invalidateServiceAreaCache } from './maps.js?v=20270102004109';

export function uploadKml(clientId){
  const input=document.createElement('input');
  input.type='file';
  input.accept='.kml,.kmz';
  input.onchange=async()=>{
    const file=input.files[0];
    if(!file) return;
    const c=state.clients.find(x=>str(x.id)===str(clientId));
    if(!c) return;
    try {
      const text=await file.text();
      const parser=new DOMParser();
      const xml=parser.parseFromString(text,'text/xml');
      const readRing=ce=>{
        const ring=ce.textContent.trim().split(/\s+/)
          .map(s=>{const p=s.split(',');return [parseFloat(p[0]),parseFloat(p[1])];})
          .filter(p=>!isNaN(p[0])&&!isNaN(p[1]));
        return ring.length>=3?ring:null;
      };
      // Keep each Polygon's inner boundaries as holes. Treating every
      // <coordinates> element as its own polygon paints a client's uncovered
      // pockets as covered and makes them read "inside" in the area check.
      const parts=[];
      for(const poly of xml.querySelectorAll('Polygon')){
        const outerEl=poly.querySelector('outerBoundaryIs coordinates');
        const outer=outerEl&&readRing(outerEl);
        if(!outer) continue;
        const part=[outer];
        for(const inner of poly.querySelectorAll('innerBoundaryIs coordinates')){
          const hole=readRing(inner);
          if(hole) part.push(hole);
        }
        parts.push(part);
      }
      if(!parts.length){
        // Not a Polygon KML (or an unusual dialect) — fall back to the old
        // every-ring read so such a file still imports.
        for(const ce of xml.querySelectorAll('coordinates')){
          const ring=readRing(ce);
          if(ring) parts.push([ring]);
        }
      }
      if(!parts.length){ showToast('No polygon coordinates found in KML file','error'); return; }
      const polygon={type:'Feature',properties:{name:c.name},geometry:parts.length===1?{type:'Polygon',coordinates:parts[0]}:{type:'MultiPolygon',coordinates:parts}};
      c.serviceAreaPolygons=polygon;
      invalidateServiceAreaCache(c.name);
      pendingWrites.value++;
      try {
        await sbUpdateClient(c.id,{service_area_polygons:polygon});
        const slug=c.name.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/-+$/,'');
        const storagePath='service-areas/'+slug+'.kml';
        try { await sbDeleteFile(storagePath); } catch(_){}
        const blob=new Blob([text],{type:'application/vnd.google-earth.kml+xml'});
        const kmlFile=new File([blob],slug+'.kml',{type:'application/vnd.google-earth.kml+xml'});
        await supabase.storage.from('client-documents').upload(storagePath,kmlFile,{cacheControl:'3600',upsert:true});
      }
      finally { pendingWrites.value--; }
      showToast('Service area polygon uploaded for '+c.name,'success');
      render();
    } catch(e){ console.error('KML parse error:',e); showToast('Failed to parse KML: '+e.message,'error'); }
  };
  input.click();
}

export async function downloadKml(clientId){
  const c=state.clients.find(x=>str(x.id)===str(clientId));
  if(!c) return;
  const slugOf=(name)=>name.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/-+$/,'');
  const slug=slugOf(c.name);
  try {
    // The file is stored under the name the client had when it was uploaded: after a rename, look there too.
    let url='', missing=null;
    for(const s of new Set([c.name,...(c.formerNames||[])].map(slugOf))){
      const { data, error }=await supabase.storage.from('client-documents').createSignedUrl('service-areas/'+s+'.kml',300);
      if(data?.signedUrl){ url=data.signedUrl; break; }
      missing=missing||error;
    }
    if(!url) throw missing||new Error('not found');
    const a=document.createElement('a');
    a.href=url;
    a.download=slug+'.kml';
    a.click();
  } catch(e){
    console.error('KML download error:',e);
    showToast('No KML file found in storage for '+c.name+'. Try re-uploading.','error');
  }
}
