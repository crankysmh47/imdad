grammar Idrl;
options { caseInsensitive = true; }

policy   : ruleDecl+ EOF ;
ruleDecl : 'RULE' IDENT 'PRIORITY' NUMBER ':' 'WHEN' orExpr
           'THEN' effect (',' effect)* ;
orExpr   : andExpr ('OR' andExpr)* ;
andExpr  : notExpr ('AND' notExpr)* ;
notExpr  : 'NOT' notExpr | atom ;
atom     : '(' orExpr ')'               # groupAtom
         | 'TAG' STRING                 # tagAtom
         | 'HAZARD' IDENT 'IS' STRING   # hazardAtom
         | 'AFFECTED' relOp NUMBER      # countAtom
         | 'PLACE_PRESENT'              # placeAtom
         | 'EVIDENCE' STRING            # evidenceAtom
         | 'FLAG' STRING                # flagAtom
         ;
relOp    : '==' | '!=' | '>=' | '<=' | '>' | '<' ;
effect   : 'DISPATCH' STRING            # dispatchEffect
         | 'ACTION' STRING              # actionEffect
         | 'URGENCY' STRING             # urgencyEffect
         | 'NOTE' STRING                # noteEffect
         ;
IDENT    : [a-z_] [a-z_0-9]* ;
NUMBER   : [0-9]+ ;
STRING   : '"' ( ~["\\\r\n] | '\\' ["\\] )* '"' ;
COMMENT  : '#' ~[\r\n]* -> skip ;
WS       : [ \t\r\n]+ -> skip ;
