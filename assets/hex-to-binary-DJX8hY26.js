function f(n){return n>=48&&n<=57?n-48:n>=97&&n<=102?n-87:n-55}function o(n){const i=new Uint8Array(n.length/2);let u=0;for(let t=0;t<n.length;t+=2){const e=f(n.charCodeAt(t)),l=f(n.charCodeAt(t+1));i[u++]=e<<4|l}return i}export{o as h};
//# sourceMappingURL=hex-to-binary-DJX8hY26.js.map
